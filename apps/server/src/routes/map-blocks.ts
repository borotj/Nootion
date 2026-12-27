import type { FastifyPluginAsync } from "fastify";
import { eq } from "drizzle-orm";
import { pluginNodeName } from "@nootion/shared";
import { pages } from "../db/schema.js";
import { insertPageBlock, readContent, updatePageBlockAttributes, type ProseMirrorNode } from "../collab.js";
import { requirePageRole } from "../permissions.js";
import { assertUnlocked } from "../locks.js";
import { listProperties } from "../databases.js";
import { HttpError, notFound, parseBody, requireUser } from "../http.js";
import { recordAgentVersion, recordSnapshot } from "../history.js";
import { visibleLayoutBlock } from "../dashboard-layout-access.js";
import { pageBlocks, placementTarget, checkNestedRetry, contentRevision, samePath, conflict, invalid, type BlockAddress } from "../dashboard-blocks.js";
import { mapBlockCreate, mapBlockUpdate } from "../map-block-contract.js";
import { MAP_NODE, mapData } from "../map-blocks.js";

const DEFAULT_RADIUS = 50;

/** Lists, adds and reconfigures the Map plugin's blocks of a page. Removal is the generic block deletion. */
export const mapBlockRoutes: FastifyPluginAsync = async (app) => {
  const db = app.db;

  const host = (userId: string, pageId: string, write: boolean) => {
    const { page } = requirePageRole(db, userId, pageId, write ? "editor" : "viewer");
    if (page.kind === "database" || page.kind === "block") throw notFound();
    if (!write) return;
    assertUnlocked(page);
    if (!app.plugins.propertyType("map", "place")) throw new HttpError(409, "plugin_disabled", "The Map plugin is not enabled; an administrator can enable it.");
  };

  /** The database a map shows: readable by the user, with columns the plugin finds coordinates in. */
  const source = (userId: string, databaseId: string) => {
    const { page } = requirePageRole(db, userId, databaseId, "viewer");
    if (page.kind !== "database") throw notFound();
    const map = app.plugins.module("map") as { detectColumns: (properties: unknown[], id: string) => { sources: unknown[] } };
    if (!map.detectColumns(listProperties(db, databaseId), "map").sources.length) throw invalid("This database has no column for coordinates.");
  };

  const readable = (userId: string, databaseId: unknown) => {
    if (typeof databaseId !== "string") return null;
    try {
      requirePageRole(db, userId, databaseId, "viewer");
      return databaseId;
    } catch (err) {
      if (err instanceof HttpError) return null;
      throw err;
    }
  };

  const record = (userId: string, pageId: string) => {
    recordAgentVersion(db, pageId, readContent(app.collab, db, pageId), userId);
    db.update(pages).set({ updatedAt: new Date(), updatedBy: userId }).where(eq(pages.id, pageId)).run();
  };

  const list = (userId: string, pageId: string) => {
    const doc = readContent(app.collab, db, pageId);
    return {
      revision: contentRevision(doc),
      blocks: pageBlocks(doc).filter(b => b.node.type === MAP_NODE).map(({ node, path }) => {
        const data = mapData(node);
        return {
          blockId: typeof node.attrs?.blockId === "string" ? node.attrs.blockId : null,
          path,
          databaseId: readable(userId, data.databaseId),
          radius: typeof data.radius === "number" ? data.radius : DEFAULT_RADIUS,
        };
      }),
    };
  };

  app.get<{ Params: { id: string } }>("/:id/map-blocks", async req => {
    const user = requireUser(req);
    host(user.id, req.params.id, false);
    return list(user.id, req.params.id);
  });

  app.post<{ Params: { id: string } }>("/:id/map-blocks", async req => {
    const user = requireUser(req);
    const pageId = req.params.id;
    const input = parseBody(mapBlockCreate, req.body);
    host(user.id, pageId, true);
    source(user.id, input.databaseId);
    const data = { databaseId: input.databaseId, ...(input.radius !== undefined ? { radius: input.radius } : {}) };
    const node: ProseMirrorNode = { type: pluginNodeName("map", "map"), attrs: { data: JSON.stringify(data), blockId: input.blockId } };
    let inserted = false;
    await insertPageBlock(app.collab, db, pageId, node, (doc, verify) => {
      host(user.id, pageId, true);
      const blocks = pageBlocks(doc);
      const canAnchor = (block: BlockAddress) => visibleLayoutBlock(db, user.id, blocks, block);
      const matches = blocks.filter(b => b.node.attrs?.blockId === input.blockId);
      if (matches.length) {
        const existing = matches[0]!.node;
        const current = mapData(existing);
        if (matches.length !== 1 || existing.type !== MAP_NODE || current.databaseId !== data.databaseId || current.radius !== data.radius)
          throw conflict("Block identity already used differently; read the page and reconcile.");
        checkNestedRetry(doc, matches[0]!.path, input.placement, canAnchor);
        return null;
      }
      const target = placementTarget(doc, input.placement, canAnchor);
      verify(target);
      inserted = true;
      return target;
    });
    if (inserted) record(user.id, pageId);
    return list(user.id, pageId);
  });

  app.patch<{ Params: { id: string } }>("/:id/map-blocks", async req => {
    const user = requireUser(req);
    const pageId = req.params.id;
    const input = parseBody(mapBlockUpdate, req.body);
    host(user.id, pageId, true);
    if (input.databaseId !== undefined) source(user.id, input.databaseId);
    let changed = false;
    await updatePageBlockAttributes(app.collab, db, pageId, doc => {
      host(user.id, pageId, true);
      if (input.expectedRevision !== contentRevision(doc)) throw conflict("Page content changed; read it again before updating.");
      const blocks = pageBlocks(doc);
      const sameId = blocks.filter(b => b.node.attrs?.blockId === input.blockId);
      const matches = input.path ? blocks.filter(b => samePath(b.path, input.path!)) : sameId;
      const block = matches[0];
      if (matches.length !== 1 || !block || block.node.type !== MAP_NODE) throw conflict("Map block missing or ambiguous; read the page again.");
      if (input.path && (sameId.length || typeof block.node.attrs?.blockId === "string")) throw conflict("This block already has an ID, or the new ID is in use.");
      const current = mapData(block.node);
      const next = {
        ...current,
        ...(input.databaseId !== undefined ? { databaseId: input.databaseId } : {}),
        ...(input.radius !== undefined ? { radius: input.radius } : {}),
      };
      const data = JSON.stringify(next);
      if (!input.path && JSON.stringify(current) === data) return null;
      changed = true;
      recordSnapshot(db, pageId, { content: doc, force: true });
      return { path: block.path, attrs: { data, blockId: input.blockId } };
    });
    if (changed) record(user.id, pageId);
    return list(user.id, pageId);
  });
};
