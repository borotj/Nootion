import type { FastifyPluginAsync } from "fastify";
import { and, eq } from "drizzle-orm";
import { isPlayableAudio } from "@nootion/shared";
import { isDeepStrictEqual } from "node:util";
import { attachments, pages } from "../db/schema.js";
import { readContent, replaceRootBlocks, type ProseMirrorNode } from "../collab.js";
import { requirePageRole } from "../permissions.js";
import { assertUnlocked } from "../locks.js";
import { notFound, parseBody, requireUser } from "../http.js";
import { recordAgentVersion, recordSnapshot } from "../history.js";
import { conflict, contentRevision, invalid } from "../dashboard-blocks.js";
import { blockInsert, blockMove, blockUpdate } from "../block-edit-contract.js";
import { blockRun, destination, freshCopy, holds, insertAt, listBlocks, moveBlocks, splice } from "../block-edit.js";
import { parseMarkdown } from "../markdown-in.js";
import { blocksMarkdown, keepBlock, type KeepContext } from "../markdown-keep.js";
import { assertTokenButtons } from "../button-guard.js";

/** Local edits of a page: list its blocks, then insert, rewrite, move or duplicate one, leaving the rest alone. */
export const blockEditRoutes: FastifyPluginAsync = async (app) => {
  const db = app.db;
  const host = (userId: string, pageId: string, edit: boolean) => {
    const access = requirePageRole(db, userId, pageId, edit ? "editor" : "viewer");
    if (access.page.kind === "database" || access.page.kind === "block") throw notFound();
    if (edit) assertUnlocked(access.page);
  };
  // MCP's Markdown extensions; wiki syntax stays as written.
  const context = (userId: string): KeepContext => ({ db, userId, appUrl: app.config.appUrl, options: { wiki: false } });

  /** Changes a page in one transaction, rewriting only the root blocks that differ, and keeps both versions. */
  async function edit(userId: string, pageId: string, expected: string, change: (doc: ProseMirrorNode) => ProseMirrorNode) {
    host(userId, pageId, true);
    let changed = false;
    await replaceRootBlocks(app.collab, db, pageId, (doc) => {
      host(userId, pageId, true);
      if (expected !== contentRevision(doc)) throw conflict("Page content changed; list the blocks again.");
      const next = change(doc);
      assertTokenButtons(db, userId, next, doc);
      const before = doc.content ?? [];
      const after = next.content ?? [];
      let from = 0;
      while (from < before.length && from < after.length && before[from] === after[from]) from++;
      let tail = 0;
      while (tail < before.length - from && tail < after.length - from && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++;
      if (from === before.length && from === after.length) return null;
      changed = true;
      recordSnapshot(db, pageId, { content: doc, force: true });
      return { from, to: before.length - tail, nodes: after.slice(from, after.length - tail) };
    });
    const after = readContent(app.collab, db, pageId);
    if (changed) {
      recordAgentVersion(db, pageId, after, userId);
      db.update(pages).set({ updatedAt: new Date(), updatedBy: userId }).where(eq(pages.id, pageId)).run();
    }
    return { changed, revision: contentRevision(after) };
  }

  app.get<{ Params: { id: string } }>("/:id/blocks", async (req) => {
    const user = requireUser(req);
    host(user.id, req.params.id, false);
    const doc = readContent(app.collab, db, req.params.id);
    const ctx = context(user.id);
    return {
      revision: contentRevision(doc),
      blocks: listBlocks(doc).map(({ node, path }) => ({
        path,
        type: node.type,
        ...(typeof node.attrs?.blockId === "string" ? { blockId: node.attrs.blockId } : {}),
        ...(typeof node.attrs?.color === "string" ? { color: node.attrs.color } : {}),
        preview: blocksMarkdown(ctx, [node]).replace(/\s+/g, " ").slice(0, 120),
      })),
    };
  });

  /** A block Markdown cannot write, from its description. */
  function newBlock(userId: string, pageId: string, block: NonNullable<ReturnType<typeof blockInsert.parse>["block"]>): ProseMirrorNode {
    if (block.type === "tableOfContents") return { type: "tableOfContents" };
    if (block.type === "column") return { type: "column", content: [{ type: "paragraph" }] };
    if (block.type === "pageLink") {
      const { page } = requirePageRole(db, userId, block.pageId, "viewer");
      return { type: "paragraph", content: [{ type: "pageLink", attrs: { pageId: page.id, title: page.title } }] };
    }
    const file = db.select().from(attachments).where(and(eq(attachments.id, block.attachmentId), eq(attachments.pageId, pageId))).get();
    if (!file) throw invalid("Attach the file to this page first.");
    const url = `/api/attachments/${file.id}`;
    if (file.mimeType.startsWith("image/")) return { type: "image", attrs: { src: url, alt: file.filename } };
    if (isPlayableAudio(file.mimeType, file.filename)) return { type: "audio", attrs: { src: url, name: file.filename } };
    if (file.mimeType.startsWith("video/")) return { type: "video", attrs: { src: url } };
    return { type: "fileAttachment", attrs: { url, name: file.filename, size: file.size, mimeType: file.mimeType } };
  }

  app.post<{ Params: { id: string } }>("/:id/blocks/insert", async (req) => {
    const user = requireUser(req);
    const pageId = req.params.id;
    const input = parseBody(blockInsert, req.body);
    host(user.id, pageId, true);
    const nodes = input.block ? [newBlock(user.id, pageId, input.block)] : (parseMarkdown(input.markdown!, context(user.id).options).content ?? []);
    if (!nodes.length) throw invalid("Nothing to insert.");
    const result = await edit(user.id, pageId, input.expectedRevision, (doc) => insertAt(doc, destination(doc, input.position), nodes));
    return { inserted: nodes.length, revision: result.revision };
  });

  app.post<{ Params: { id: string } }>("/:id/blocks/update", async (req) => {
    const user = requireUser(req);
    const input = parseBody(blockUpdate, req.body);
    const ctx = context(user.id);
    const result = await edit(user.id, req.params.id, input.expectedRevision, (doc) => {
      const [old] = blockRun(doc, input.path);
      let nodes = [old!];
      if (input.markdown !== undefined && input.markdown.trim() !== blocksMarkdown(ctx, [old!])) {
        nodes = keepBlock(ctx, old!, parseMarkdown(input.markdown, ctx.options).content ?? [], !!input.confirmLoss);
      }
      if (input.color !== undefined) {
        if (nodes.length !== 1) throw invalid("A color applies to one block.");
        nodes = [{ ...nodes[0]!, attrs: { ...nodes[0]!.attrs, color: input.color } }];
      }
      if (isDeepStrictEqual(nodes, [old])) return doc;
      return splice(doc, input.path.slice(0, -1), input.path.at(-1)!, 1, nodes);
    });
    return { revision: result.revision };
  });

  app.post<{ Params: { id: string } }>("/:id/blocks/move", async (req) => {
    const user = requireUser(req);
    const pageId = req.params.id;
    const input = parseBody(blockMove, req.body);
    const count = input.count ?? 1;
    const target = input.targetPageId && input.targetPageId !== pageId ? input.targetPageId : null;
    const tied = (n: ProseMirrorNode) => n.type === "databaseBlock";
    if (!target) {
      const result = await edit(user.id, pageId, input.expectedRevision, (doc) => {
        if (!input.copy) return moveBlocks(doc, input.path, count, input.position);
        const nodes = blockRun(doc, input.path, count);
        if (nodes.some((n) => holds(n, tied))) throw invalid("A database block cannot be duplicated: create a linked view instead.");
        return insertAt(doc, destination(doc, input.position), nodes.map(freshCopy));
      });
      return { revision: result.revision };
    }
    if (!input.targetExpectedRevision) throw invalid("targetExpectedRevision is required with targetPageId.");
    host(user.id, pageId, !input.copy);
    const source = readContent(app.collab, db, pageId);
    if (input.expectedRevision !== contentRevision(source)) throw conflict("Page content changed; list the blocks again.");
    const nodes = blockRun(source, input.path, count);
    // What belongs to its page stays there: views, buttons' links, calendar feeds, files, subpages, synced content.
    const bound = (n: ProseMirrorNode) =>
      ["databaseBlock", "buttonBlock", "calendarBlock", "syncedBlock", "column"].includes(n.type) ||
      /\/api\/attachments\//.test(JSON.stringify(n.attrs ?? {}) + JSON.stringify(n.marks ?? [])) ||
      (n.type === "pageLink" && db.select({ parentId: pages.parentId }).from(pages).where(eq(pages.id, String(n.attrs?.pageId))).get()?.parentId === pageId);
    if (nodes.some((n) => holds(n, bound))) {
      throw invalid("These blocks belong to their page (database view, button, calendar, synced block, attached file or subpage line) and cannot go to another page.");
    }
    // Added there first: if anything fails in between, nothing is lost.
    const added = await edit(user.id, target, input.targetExpectedRevision, (doc) => insertAt(doc, destination(doc, input.position), nodes.map(freshCopy)));
    if (input.copy) return { targetRevision: added.revision };
    const removed = await edit(user.id, pageId, input.expectedRevision, (doc) => splice(doc, input.path.slice(0, -1), input.path.at(-1)!, count, []));
    return { revision: removed.revision, targetRevision: added.revision };
  });
};
