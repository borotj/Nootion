import type { FastifyPluginAsync } from "fastify";
import { eq } from "drizzle-orm";
import { listAttachments, sendAttachment, storeAttachment } from "../attachments.js";
import { attachments } from "../db/schema.js";
import { HttpError, notFound, requireUser } from "../http.js";
import { requirePageRole } from "../permissions.js";
import { t } from "@nootion/shared";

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

  app.get<{ Params: { id: string }; Querystring: { download?: string } }>("/attachments/:id", async (req, reply) => {
    const user = requireUser(req);
    const a = db.select().from(attachments).where(eq(attachments.id, req.params.id)).get();
    if (!a) throw notFound();
    requirePageRole(db, user.id, a.pageId, "viewer");
    return sendAttachment(reply, dataDir, a, req.query.download !== undefined, req.headers.range);
  });
};
