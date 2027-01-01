import { randomBytes } from "node:crypto";
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from "fastify";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { buttonConfigSchema, publicLinkProtectionInput, publicLinkUnlockInput, runButtonInput, t, type ButtonConfig } from "@nootion/shared";
import { HttpError, notFound, parseBody, requireUser } from "../http.js";
import { actingAs, buttonConfigHash, findButtonBlock, requestRunner, resolveButton, runButton } from "../buttons.js";
import { readFormUpload, removeFormFiles } from "../button-files.js";
import { readsRows, resolveFields } from "../button-choices.js";
import { publicForms, users } from "../db/schema.js";
import { getChain, isTrashed, requirePageRole } from "../permissions.js";
import { getPageMeta } from "../pages.js";
import { audit } from "../audit.js";
import { verifyPassword } from "../auth/password.js";
import { isExpired, protectionInfo, protectionUpdate, requireOpen, setUnlockCookie, tooManyAttempts, unlockLimiter } from "../public-access.js";

const blockInput = z.object({ pageId: z.string().min(1), blockId: z.string().min(1) });
const linkInput = blockInput.extend(publicLinkProtectionInput.shape).extend({
  /** The button's settings as the person sees them: saying so approves its steps, which then run with their rights. */
  config: buttonConfigSchema.optional(),
});

/** Buttons in pages and databases: their steps run on the server, as the person clicking. */
export const buttonRoutes: FastifyPluginAsync = async (app) => {
  const { db } = app;

  app.post("/run", { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (req) => {
    const user = requireUser(req);
    // A form with files is sent as multipart, the answers in one of its parts.
    const upload = req.isMultipart() ? await readFormUpload(app, req) : null;
    try {
      const input = parseBody(runButtonInput, upload ? upload.input : req.body);
      return await runButton(app, requestRunner(req), resolveButton(app, user, input.source), input, upload?.files);
    } finally {
      if (upload) await removeFormFiles(upload.files);
    }
  });

  // The form of a button, with the choices its fields read from columns, as this person sees them.
  app.post("/choices", async (req) => {
    const user = requireUser(req);
    const { source } = parseBody(runButtonInput.pick({ source: true }), req.body);
    return { fields: resolveFields(db, user.id, resolveButton(app, user, source).config) };
  });

  const findLink = (pageId: string, blockId: string) =>
    db
      .select()
      .from(publicForms)
      .where(and(eq(publicForms.pageId, pageId), eq(publicForms.blockId, blockId)))
      .get();
  // What editors see of a link: its address and protection, whose rights its steps use, and whether it is paused
  // because its steps changed since that person approved them.
  const linkInfo = (link: typeof publicForms.$inferSelect | undefined, config: ButtonConfig | null) => {
    if (!link) return { link: null };
    const author = db.select({ id: users.id, name: users.name }).from(users).where(eq(users.id, link.userId)).get();
    return {
      link: {
        token: link.token,
        url: `${app.config.appUrl}/f/${link.token}`,
        ...protectionInfo(link),
        author: author ?? null,
        paused: !config || !link.configHash || link.configHash !== buttonConfigHash(config),
      },
    };
  };

  // The public link of a button's form: people without an account fill it in, and its steps run as the link's author.
  app.get<{ Querystring: { pageId?: string; blockId?: string } }>("/public-link", async (req) => {
    const user = requireUser(req);
    const { pageId, blockId } = parseBody(blockInput, req.query);
    requirePageRole(db, user.id, pageId, "editor");
    return linkInfo(findLink(pageId, blockId), findButtonBlock(app.collab, db, pageId, blockId));
  });

  /**
   * Makes the link, or changes its password and end date (fields left out keep their value). With `config`, the
   * person approves those steps: the link then runs them with their rights, as long as the button still has them.
   * Without it, only the person whose rights the link uses may change its protection.
   */
  app.put("/public-link", async (req) => {
    const user = requireUser(req);
    const { pageId, blockId, config: approved, ...input } = parseBody(linkInput, req.body);
    const { page } = requirePageRole(db, user.id, pageId, "editor");
    const live = findButtonBlock(app.collab, db, pageId, blockId);
    if (!live) throw notFound();
    const shown = approved ?? live;
    if (!shown.form) throw new HttpError(400, "no_form", t("button.publicNeedsForm"));
    // What is approved here answers strangers: no files, and no column listing rows.
    if (approved || !findLink(pageId, blockId)) {
      if (shown.form.fields.some((f) => f.type === "file")) throw new HttpError(400, "public_files", t("button.publicNoFiles"));
      if (readsRows(db, user.id, shown)) throw new HttpError(400, "public_rows", t("button.publicNoRows"));
    }
    const protection = await protectionUpdate(input);
    const existing = findLink(pageId, blockId);
    const target = { type: "form" as const, id: pageId, label: page.title };
    const facts = (l: typeof publicForms.$inferSelect) => ({
      blockId,
      password: !!l.passwordHash,
      expiresAt: l.expiresAt?.toISOString() ?? null,
      ...(approved ? { approvedBy: user.id } : {}),
    });
    if (existing) {
      const approval = approved ? { userId: user.id, configHash: buttonConfigHash(approved) } : {};
      const unchanged = approved && approval.userId === existing.userId && approval.configHash === existing.configHash;
      if (unchanged && !Object.keys(protection).length) return linkInfo(existing, live);
      if (!approved) {
        if (!Object.keys(protection).length) return linkInfo(existing, live);
        if (existing.userId !== user.id) throw new HttpError(403, "not_link_author", t("button.publicAuthorOnly"));
      }
      const changed = db
        .update(publicForms)
        .set({ ...protection, ...approval })
        .where(eq(publicForms.token, existing.token))
        .returning()
        .get();
      audit(db, req, { action: "form.public_link_changed", target, details: facts(changed) });
      return linkInfo(changed, live);
    }
    const link = db
      .insert(publicForms)
      .values({
        token: randomBytes(18).toString("base64url"),
        pageId,
        blockId,
        userId: user.id,
        configHash: buttonConfigHash(approved ?? live),
        ...protection,
      })
      .returning()
      .get();
    audit(db, req, { action: "form.public_link_created", target, details: facts(link) });
    return linkInfo(link, live);
  });

  app.delete("/public-link", async (req) => {
    const user = requireUser(req);
    const { pageId, blockId } = parseBody(blockInput, req.body);
    const { page } = requirePageRole(db, user.id, pageId, "editor");
    const removed = db
      .delete(publicForms)
      .where(and(eq(publicForms.pageId, pageId), eq(publicForms.blockId, blockId)))
      .run().changes;
    if (removed) audit(db, req, { action: "form.public_link_removed", target: { type: "form", id: pageId, label: page.title }, details: { blockId } });
    return { ok: true };
  });
};

/** Public forms, reached by their link without an account. */
export const publicFormRoutes: FastifyPluginAsync = async (app) => {
  const { db } = app;

  const find = (token: string) => {
    const link = db.select().from(publicForms).where(eq(publicForms.token, token)).get();
    if (!link || isTrashed(getChain(db, link.pageId))) throw notFound();
    return link;
  };

  const attempts = unlockLimiter();

  // The visitor types the form's password; the right one is remembered by a cookie for this form only.
  app.post<{ Params: { token: string } }>("/:token/unlock", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (req, reply) => {
    const link = find(req.params.token);
    const { password } = parseBody(publicLinkUnlockInput, req.body);
    if (isExpired(link)) return requireOpen(app, req, reply, "form", link);
    if (!link.passwordHash) return { ok: true };
    if (!attempts(link.token)) throw tooManyAttempts();
    if (!(await verifyPassword(link.passwordHash, password))) throw new HttpError(403, "bad_password", t("public.badPassword"));
    setUnlockCookie(app, reply, "form", link);
    return { ok: true };
  });

  const resolve = (req: FastifyRequest<{ Params: { token: string } }>, reply: FastifyReply) => {
    const link = find(req.params.token);
    requireOpen(app, req, reply, "form", link);
    const config = findButtonBlock(app.collab, db, link.pageId, link.blockId);
    const author = db.select().from(users).where(eq(users.id, link.userId)).get();
    if (!config?.form || !author || author.disabled) throw notFound();
    // Its steps changed since the person whose rights it uses approved them: closed until someone approves them again.
    if (!link.configHash || link.configHash !== buttonConfigHash(config)) throw new HttpError(404, "form_paused", t("publicForm.notFound"));
    // A column changed into a relation after the approval must not list its rows to strangers.
    if (config.form.fields.some((f) => f.type === "file") || readsRows(db, author.id, config)) throw new HttpError(410, "form_closed", t("dbForm.closed"));
    return { link, config, form: config.form, author };
  };

  app.get<{ Params: { token: string } }>("/:token", async (req, reply) => {
    const { link, config, form, author } = resolve(req, reply);
    return {
      title: form.title || config.label || getPageMeta(db, link.pageId)?.title || "",
      submitLabel: config.label,
      color: config.color,
      fields: resolveFields(db, author.id, config),
    };
  });

  app.post<{ Params: { token: string } }>("/:token", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req, reply) => {
    const { link, config, author } = resolve(req, reply);
    const input = parseBody(runButtonInput.omit({ source: true }), req.body);
    const ctx = { config, pageId: link.pageId, row: null };
    await runButton(app, actingAs(author, req.headers["accept-language"]), ctx, {
      ...input,
      source: { kind: "block", pageId: link.pageId, blockId: link.blockId },
    });
    return { ok: true };
  });
};
