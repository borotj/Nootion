import type { FastifyPluginAsync } from "fastify";
import { eq, inArray, like } from "drizzle-orm";
import { countFileBlocks, listAttachments, renameFileBlocks, sendAttachment, storeAttachment } from "../attachments.js";
import { attachments, pages } from "../db/schema.js";
import { fileStore, isFileBusy } from "../files.js";
import { HttpError, notFound, parseBody, requireUser } from "../http.js";
import { assertUnlocked, isLocked } from "../locks.js";
import { getPageRole, requirePageRole } from "../permissions.js";
import { audit } from "../audit.js";
import { atLeast, renameAttachmentInput, renamedFilename, t } from "@nootion/shared";
import { CONTENT_FIELD, editContent, readContent } from "../collab.js";
import { attachmentUses, removeFileBlocks, withoutFileCells } from "../attachment-uses.js";

export const attachmentRoutes: FastifyPluginAsync = async (app) => {
  const db = app.db;
  const dataDir = app.config.dataDir;

  app.get<{ Params: { id: string } }>("/pages/:id/attachments", async (req) => {
    const user = requireUser(req);
    requirePageRole(db, user.id, req.params.id, "viewer");
    return { attachments: listAttachments(db, req.params.id) };
  });

  app.post<{ Params: { id: string }; Querystring: { insert?: string } }>("/pages/:id/attachments", async (req) => {
    const user = requireUser(req);
    requirePageRole(db, user.id, req.params.id, "editor");
    const file = await req.file();
    if (!file) throw new HttpError(400, "no_file", t("error.noFile"));
    return storeAttachment(app, { pageId: req.params.id, userId: user.id, file, insert: req.query.insert === "true" });
  });

  // Deletes a file for good, once nothing shows it any more (pages in the trash and open ones included). Older versions
  // of pages don't count.
  app.delete<{ Params: { id: string; attachmentId: string } }>("/pages/:id/attachments/:attachmentId", async (req) => {
    const user = requireUser(req);
    const { page } = requirePageRole(db, user.id, req.params.id, "editor");
    const a = db.select().from(attachments).where(eq(attachments.id, req.params.attachmentId)).get();
    if (!a || a.pageId !== page.id) throw notFound();
    assertUnlocked(page);
    const uses = attachmentUses(db, app.collab, a.id, { history: false });
    if (uses.pageIds.size) {
      // Only pages the user can see are named.
      const seen = db
        .select({ id: pages.id, title: pages.title })
        .from(pages)
        .where(inArray(pages.id, [...uses.pageIds]))
        .all()
        .filter((p) => atLeast(getPageRole(db, user.id, p.id, { includeTrashed: true }), "viewer"));
      const names = seen.map((p) => `"${p.title}" (${p.id})`);
      if (seen.length < uses.pageIds.size) names.push(t("error.attachmentInUseHidden"));
      throw new HttpError(409, "attachment_in_use", t("error.attachmentInUse", { count: uses.pageIds.size, pages: names.join(", ") }));
    }
    if (uses.elsewhere) throw new HttpError(409, "attachment_in_use", t("error.fileInUseElsewhere"));
    db.delete(attachments).where(eq(attachments.id, a.id)).run();
    // A file still being written is left to the orphan cleaner.
    if (!isFileBusy(a.id)) await fileStore(dataDir).remove(a.id).catch((err) => req.log.warn({ err }, "Couldn't remove a deleted file"));
    audit(db, req, { action: "file.deleted", target: { type: "page", id: page.id, label: page.title }, details: { file: a.filename } });
    return { ok: true, deleted: { id: a.id, filename: a.filename } };
  });

  app.get<{ Params: { id: string }; Querystring: { download?: string } }>("/attachments/:id", async (req, reply) => {
    const user = requireUser(req);
    const a = db.select().from(attachments).where(eq(attachments.id, req.params.id)).get();
    if (!a) throw notFound();
    requirePageRole(db, user.id, a.pageId, "viewer");
    return sendAttachment(reply, dataDir, a, req.query.download !== undefined, req.headers.range);
  });

  // What a link to a file is, so the app opens it the right way (PDF viewer, image viewer or download).
  app.get<{ Params: { id: string } }>("/attachments/:id/info", async (req) => {
    const user = requireUser(req);
    const a = db.select().from(attachments).where(eq(attachments.id, req.params.id)).get();
    if (!a) throw notFound();
    requirePageRole(db, user.id, a.pageId, "viewer");
    return { attachment: { id: a.id, filename: a.filename, mimeType: a.mimeType, size: a.size, url: `/api/attachments/${a.id}` } };
  });

  /**
   * Renames a file (an editor of its page): the name it downloads under, and the title of the blocks that show it
   * under its old name, in every page the user can edit. A block given a title of its own keeps it. The extension
   * stays (added back when left out).
   */
  app.patch<{ Params: { id: string } }>("/attachments/:id", async (req) => {
    const user = requireUser(req);
    const a = db.select().from(attachments).where(eq(attachments.id, req.params.id)).get();
    if (!a) throw notFound();
    const { page } = requirePageRole(db, user.id, a.pageId, "editor");
    assertUnlocked(page);
    const filename = renamedFilename(a.filename, parseBody(renameAttachmentInput, req.body).filename);
    if (!filename) throw new HttpError(400, "invalid_filename", t("error.fileNameRequired"));
    let blocks = 0;
    if (filename !== a.filename) {
      db.update(attachments).set({ filename }).where(eq(attachments.id, a.id)).run();
      const url = `/api/attachments/${a.id}`;
      // The pages that show the file: its own, the ones whose content links to it, and the ones being edited now.
      const stored = db
        .select({ id: pages.id })
        .from(pages)
        .where(like(pages.contentJson, `%${url}%`))
        .all()
        .map((p) => p.id);
      for (const pageId of new Set([a.pageId, ...stored, ...app.collab.documents.keys()])) {
        if (!atLeast(getPageRole(db, user.id, pageId), "editor") || isLocked(db, pageId)) continue;
        if (!countFileBlocks(readContent(app.collab, db, pageId), a.id, a.filename)) continue;
        await editContent(app.collab, db, pageId, (doc) =>
          doc.transact(() => {
            blocks += renameFileBlocks(doc.getXmlFragment(CONTENT_FIELD), a.id, a.filename, filename);
          }),
        );
      }
    }
    return { attachment: { id: a.id, filename, mimeType: a.mimeType, size: a.size, url: `/api/attachments/${a.id}` }, blocks };
  });

  /**
   * Deletes a file for good: its row (with its highlights) and the stored file. `page`: the page the user deletes it
   * from, whose blocks and file cells showing it go with it. Refused (409) while anything else still shows it: another
   * page, a cover, an icon, a template… Older versions of pages don't count: they show it missing afterwards.
   */
  app.delete<{ Params: { id: string }; Querystring: { page?: string } }>("/attachments/:id", async (req, reply) => {
    const user = requireUser(req);
    const a = db.select().from(attachments).where(eq(attachments.id, req.params.id)).get();
    if (!a) throw notFound();
    const { page: own } = requirePageRole(db, user.id, a.pageId, "editor");
    const from = req.query.page ? requirePageRole(db, user.id, req.query.page, "editor").page : own;
    // The page that owns the file is changed too: its lock holds, whatever page the request comes from.
    assertUnlocked(own);
    assertUnlocked(from);
    const uses = attachmentUses(db, app.collab, a.id, { except: req.query.page ? from.id : null, history: false });
    if (uses.pageIds.size || uses.elsewhere) {
      // The pages the user can see, those in the trash included (they can be restored).
      const shown = db
        .select({ id: pages.id, title: pages.title })
        .from(pages)
        .where(inArray(pages.id, [...uses.pageIds]))
        .all()
        .filter((p) => atLeast(getPageRole(db, user.id, p.id, { includeTrashed: true }), "viewer"))
        .map((p) => ({ ...p, trashed: !getPageRole(db, user.id, p.id) }));
      const names = shown.map((p) => {
        const title = p.title || t("common.untitled");
        return p.trashed ? t("error.fileInTrash", { title }) : title;
      });
      return reply.status(409).send({
        error: "file_in_use",
        message: names.length ? t("error.fileInUse", { pages: names.join(", ") }) : t("error.fileInUseElsewhere"),
        pages: shown,
        elsewhere: uses.pageIds.size - shown.length + uses.elsewhere,
      });
    }
    let blocks = 0;
    let cells = 0;
    if (req.query.page) {
      if (JSON.stringify(readContent(app.collab, db, from.id)).includes(a.id))
        await editContent(app.collab, db, from.id, (doc) =>
          doc.transact(() => {
            blocks += removeFileBlocks(doc.getXmlFragment(CONTENT_FIELD), a.id);
          }),
        );
      const props = db.select({ props: pages.props }).from(pages).where(eq(pages.id, from.id)).get()?.props;
      if (props) {
        const kept = withoutFileCells(props, a.id);
        if (kept.removed) {
          cells = kept.removed;
          db.update(pages).set({ props: kept.props, updatedAt: new Date(), updatedBy: user.id }).where(eq(pages.id, from.id)).run();
        }
      }
    }
    db.delete(attachments).where(eq(attachments.id, a.id)).run();
    await fileStore(dataDir).remove(a.id);
    audit(db, req, { action: "file.deleted", target: { type: "page", id: own.id, label: own.title }, details: { file: a.filename } });
    return { deleted: true, blocks, cells };
  });
};
