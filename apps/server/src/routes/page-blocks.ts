import type { FastifyPluginAsync } from "fastify";
import { eq } from "drizzle-orm";
import { pages } from "../db/schema.js";
import { readContent, updatePageBlockAttributes, type ProseMirrorNode } from "../collab.js";
import { requirePageRole } from "../permissions.js";
import { assertUnlocked } from "../locks.js";
import { notFound, parseBody, requireUser } from "../http.js";
import { recordAgentVersion, recordSnapshot } from "../history.js";
import { blockDelete } from "../block-delete-contract.js";
import { pageBlocks, layoutColumn, samePath, contentRevision, conflict, invalid, type BlockAddress } from "../dashboard-blocks.js";

/** A column group is removed only when it holds nothing but empty paragraphs: its content is never deleted with it. */
const emptyGroup = (node: ProseMirrorNode) => (node.content ?? []).every(column => (column.content ?? []).every(b => b.type === "paragraph" && !b.content?.length));

/** Removes one block of a page's root or of a native column, one at a time, after saving the page as a version. */
export const pageBlockRoutes: FastifyPluginAsync = async (app) => {
  const db = app.db;
  const host = (userId: string, pageId: string) => {
    const access = requirePageRole(db, userId, pageId, "editor");
    if (access.page.kind === "database" || access.page.kind === "block") throw notFound();
    assertUnlocked(access.page);
  };

  app.post<{ Params: { id: string } }>("/:id/blocks/delete", async req => {
    const user = requireUser(req);
    const pageId = req.params.id;
    const input = parseBody(blockDelete, req.body);
    host(user.id, pageId);
    let removed: { type: string; blockId: string | null; linkId: string | null; path: number[] } | undefined;
    await updatePageBlockAttributes(app.collab, db, pageId, doc => {
      host(user.id, pageId);
      if (input.expectedRevision !== contentRevision(doc)) throw conflict("Page content changed; read or list it again before deleting.");
      const blocks = pageBlocks(doc);
      let matches: BlockAddress[];
      if (input.blockId !== undefined) matches = blocks.filter(b => b.node.attrs?.blockId === input.blockId);
      else if (input.linkId !== undefined) matches = blocks.filter(b => b.node.type === "databaseBlock" && b.node.attrs?.linked === true && b.node.attrs?.linkId === input.linkId);
      else matches = blocks.filter(b => samePath(b.path, input.path!));
      if (matches.length !== 1) throw conflict("Block address missing or ambiguous; list again.");
      const block = matches[0]!;
      const parent = block.path.slice(0, -1);
      if (block.node.type !== "column" && parent.length && !layoutColumn(doc, parent)) throw invalid("Only a block of the page root or of a native column can be deleted.");
      const { type, attrs } = block.node;
      if (type === "column") {
        // An empty column leaves a group of three.
        const group = pageBlocks(doc).find(b => samePath(b.path, parent))!.node;
        if (group.content!.length < 3 || !emptyGroup({ type: "columns", content: [block.node] })) throw invalid("Only an empty column of a group of three can be deleted.");
      }
      if (type === "columns" && !emptyGroup(block.node)) throw invalid("This column group holds content: delete its blocks first.");
      if (type === "databaseBlock" && attrs?.linked !== true) throw invalid("This database is a page of its own: use trash_page. Only linked database blocks are deleted here.");
      removed = { type, blockId: typeof attrs?.blockId === "string" ? attrs.blockId : null, linkId: typeof attrs?.linkId === "string" ? attrs.linkId : null, path: block.path };
      // Keep the page as it was, so restore_page_version brings the block back.
      recordSnapshot(db, pageId, { content: doc, force: true });
      return { path: block.path, node: null };
    });
    const after = readContent(app.collab, db, pageId);
    recordAgentVersion(db, pageId, after, user.id);
    db.update(pages).set({ updatedAt: new Date(), updatedBy: user.id }).where(eq(pages.id, pageId)).run();
    return { deleted: true, ...removed, revision: contentRevision(after) };
  });
};
