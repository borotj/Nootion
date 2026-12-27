import { randomUUID } from "node:crypto";
import type { FastifyPluginAsync } from "fastify";
import { eq } from "drizzle-orm";
import { fileFieldsIn, buttonBlockCreate, buttonBlockUpdate, buttonConfigSchema, type ButtonConfig } from "@nootion/shared";
import { choicesOf } from "../button-choices.js";
import { assertTokenButton } from "../button-guard.js";
import { insertPageBlock, readContent, updatePageBlockAttributes, type ProseMirrorNode } from "../collab.js";
import { pages } from "../db/schema.js";
import { contentRevision, conflict, invalid, pageBlocks } from "../dashboard-blocks.js";
import { listProperties } from "../databases.js";
import { recordAgentVersion, recordSnapshot } from "../history.js";
import { notFound, parseBody, requireUser } from "../http.js";
import { assertUnlocked } from "../locks.js";
import { requirePageRole } from "../permissions.js";

const configOf = (node: ProseMirrorNode): ButtonConfig | null => buttonConfigSchema.safeParse(node.attrs?.config ?? {}).data ?? null;

/**
 * Form buttons as agents set them up: a button block that opens a form and adds rows. Other steps are never written,
 * and a button that has some is left alone. Public links are made and approved elsewhere, by people only.
 */
export const buttonBlockRoutes: FastifyPluginAsync = async (app) => {
  const { db } = app;

  const host = (userId: string, pageId: string, edit: boolean) => {
    const { page } = requirePageRole(db, userId, pageId, edit ? "editor" : "viewer");
    if (page.kind === "database" || page.kind === "block") throw notFound();
    if (edit) assertUnlocked(page);
    return page;
  };

  /** The rows go to databases the writer edits, into their columns. */
  const check = (userId: string, config: ButtonConfig) => {
    for (const step of config.steps) {
      if (step.type !== "add_row") throw invalid("Only add_row steps can be written.");
      const { page } = requirePageRole(db, userId, step.databaseId, "editor");
      if (page.kind !== "database") throw notFound();
      const columns = new Set(listProperties(db, page.id).map((p) => p.id));
      const unknown = Object.keys(step.values).find((id) => !columns.has(id));
      if (unknown) throw invalid(`Unknown property: ${unknown}.`);
    }
    assertTokenButton(db, userId, config);
    for (const field of config.form?.fields ?? []) {
      if (field.type !== "file") continue;
      const kept = config.steps.some((s) => s.type === "add_row" && listProperties(db, s.databaseId).some((p) => p.type === "file" && fileFieldsIn(s.values[p.id] ?? "", [field]).length));
      if (!kept) throw invalid(`Map {{form.${field.label}}} to a files column.`);
    }
    for (const field of config.form?.fields ?? []) {
      if (field.multiple && field.type !== "select") throw invalid("Only a select field takes several choices.");
      if (field.default === "all" && !field.multiple) throw invalid('default "all" needs a select field with multiple.');
      if (field.default === "today" && field.type !== "date") throw invalid('default "today" needs a date field.');
      if (field.multiple && !field.source && field.options?.some((o) => o.includes(","))) throw invalid("With several choices, an option can't hold a comma.");
      if (!field.source) continue;
      if (field.type !== "select") throw invalid("Only a select field has a source.");
      choicesOf(db, userId, field.source);
    }
  };

  const record = (userId: string, pageId: string) => {
    recordAgentVersion(db, pageId, readContent(app.collab, db, pageId), userId);
    db.update(pages).set({ updatedAt: new Date(), updatedBy: userId }).where(eq(pages.id, pageId)).run();
  };

  app.get<{ Params: { id: string } }>("/:id/button-blocks", async (req) => {
    const user = requireUser(req);
    const page = host(user.id, req.params.id, false);
    const doc = readContent(app.collab, db, page.id);
    return {
      revision: contentRevision(doc),
      blocks: pageBlocks(doc).flatMap(({ node, path }) => {
        const config = node.type === "buttonBlock" ? configOf(node) : null;
        if (!config) return [];
        // What other steps do (a webhook's address) is not handed out.
        const steps = config.steps.map((s) => (s.type === "add_row" ? s : { type: s.type }));
        return [{ blockId: (node.attrs?.id as string | undefined) ?? null, path, ...config, steps }];
      }),
    };
  });

  app.post<{ Params: { id: string } }>("/:id/button-blocks", async (req) => {
    const user = requireUser(req);
    const config = parseBody(buttonBlockCreate, req.body);
    const page = host(user.id, req.params.id, true);
    check(user.id, config);
    const blockId = randomUUID();
    recordSnapshot(db, page.id, { content: readContent(app.collab, db, page.id), force: true });
    await insertPageBlock(app.collab, db, page.id, { type: "buttonBlock", attrs: { id: blockId, config } }, (doc) => doc.content?.length ?? 0);
    record(user.id, page.id);
    return { blockId };
  });

  app.patch<{ Params: { id: string } }>("/:id/button-blocks", async (req) => {
    const user = requireUser(req);
    const { blockId, expectedRevision, ...patch } = parseBody(buttonBlockUpdate, req.body);
    const page = host(user.id, req.params.id, true);
    recordSnapshot(db, page.id, { content: readContent(app.collab, db, page.id), force: true });
    await updatePageBlockAttributes(app.collab, db, page.id, (doc) => {
      if (contentRevision(doc) !== expectedRevision) throw conflict("Page content changed; list again.");
      const matches = pageBlocks(doc).filter((b) => b.node.type === "buttonBlock" && b.node.attrs?.id === blockId);
      if (matches.length !== 1) throw notFound();
      const current = configOf(matches[0]!.node);
      if (!current || current.steps.some((s) => s.type !== "add_row")) throw invalid("This button does more than add rows: change it in the app.");
      const config = buttonConfigSchema.parse({ ...current, ...patch });
      check(user.id, config);
      return { path: matches[0]!.path, attrs: { config } };
    });
    record(user.id, page.id);
    return { blockId };
  });
};
