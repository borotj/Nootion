import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { FastifyPluginAsync } from "fastify";
import { eq } from "drizzle-orm";
import { atLeast, calendarDateProp } from "@nootion/shared";
import { pages } from "../db/schema.js";
import { listProperties, listViews } from "../databases.js";
import { readContent, insertPageBlock, updatePageBlockAttributes, type ProseMirrorNode } from "../collab.js";
import { requirePageRole } from "../permissions.js";
import { assertUnlocked } from "../locks.js";
import { HttpError, notFound, parseBody, requireUser } from "../http.js";
import { recordAgentVersion } from "../history.js";
import { widgetConfig, widgetCreate, widgetUpdate, widgetKinds, type WidgetConfig, type WidgetKind } from "../dashboard-widget-contract.js";
import { pageBlocks, placementIndex, contentRevision, conflict, invalid, type BlockAddress } from "../dashboard-blocks.js";

const groupTypes = ["title", "status", "select", "multi_select", "checkbox", "person", "created_by", "last_edited_by", "date", "created_time", "last_edited_time", "text", "url", "email", "number"];
const numberTypes = ["number", "currency", "percent"];
const authorTypes = ["text", "select", "status"];
const fields: Record<WidgetKind, string[]> = {
  databaseRows: ["databaseId", "viewId", "limit"],
  progressBar: ["databaseId", "viewId", "checkbox", "label"],
  chart: ["databaseId", "viewId", "chartType", "groupBy", "measure"],
  calendarBlock: ["sources", "mode"],
  upcomingEvents: ["sources", "days"],
  quoteOfDay: ["databaseId", "viewId", "authorProp"],
};
const nativeKey = (key: string) => key === "chartType" ? "kind" : key;
const multi = (kind: string) => kind === "calendarBlock" || kind === "upcomingEvents";
const plainRecord = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);

function sourceRecords(node: ProseMirrorNode): Record<string, unknown>[] {
  const sources = node.attrs?.sources;
  if (!Array.isArray(sources) || !sources.length || sources.length > 20 || !sources.every(plainRecord)) throw invalid("Invalid or unconfigured widget sources.");
  return sources;
}

/** Never follow synced references or interpret non-database modes as database widgets. */
function widgetKind(node: ProseMirrorNode): WidgetKind | undefined {
  if (!(widgetKinds as readonly string[]).includes(node.type)) return undefined;
  if (node.type === "progressBar" && node.attrs?.mode !== "database") return undefined;
  if (multi(node.type) ? !Array.isArray(node.attrs?.sources) || node.attrs.sources.length === 0 : !node.attrs?.databaseId) return undefined;
  return node.type as WidgetKind;
}

function sourceIds(node: ProseMirrorNode): string[] {
  const ids = multi(node.type) ? sourceRecords(node).map(s => s.databaseId) : [node.attrs?.databaseId];
  if (!ids.every((id): id is string => typeof id === "string" && id.length > 0 && id.length <= 64)) throw invalid("Invalid widget source.");
  if (new Set(ids).size !== ids.length) throw conflict("Duplicate widget sources.");
  return ids;
}

/** Project only supported fields. Stored native attributes outside the contract are not exposed or overwritten. */
function storedConfig(node: ProseMirrorNode): WidgetConfig {
  const kind = widgetKind(node);
  if (!kind) throw notFound();
  const attrs = node.attrs ?? {};
  const data = Object.fromEntries(fields[kind].map(k => [k, attrs[nativeKey(k)]]));
  if (multi(kind)) {
    data.sources = sourceRecords(node).map(s => ({ databaseId: s.databaseId, propertyId: s.propertyId === undefined ? null : s.propertyId, color: s.color === undefined ? "blue" : s.color }));
  }
  return parseBody(widgetConfig, { kind, ...data });
}

function nativeAttrs(config: WidgetConfig): Record<string, unknown> {
  const attrs = Object.fromEntries(Object.entries(config).filter(([k]) => k !== "kind").map(([k, v]) => [nativeKey(k), v]));
  if (config.kind === "progressBar") attrs.mode = "database";
  return attrs;
}

function nativeId(node: ProseMirrorNode): string | null {
  const id = node.attrs?.blockId;
  if (id === undefined || id === null || id === "") return null;
  if (typeof id !== "string" || id.length > 100) throw conflict("Invalid native block identity.");
  return id;
}

function checkIdentity(blocks: BlockAddress[], node: ProseMirrorNode) {
  const id = nativeId(node);
  if (id !== null && blocks.filter(b => b.node.attrs?.blockId === id).length !== 1) throw conflict("Ambiguous native block identity.");
  // A calendar feed has its own identity, unrelated to the widget address.
  const feedId = node.type === "calendarBlock" ? node.attrs?.id : null;
  if (feedId && blocks.filter(b => b.node.type === "calendarBlock" && b.node.attrs?.id === feedId).length !== 1) throw conflict("Ambiguous calendar identity.");
  return id;
}

export const dashboardWidgetRoutes: FastifyPluginAsync = async (app) => {
  const db = app.db;
  const host = (userId: string, pageId: string, edit: boolean) => {
    const access = requirePageRole(db, userId, pageId, edit ? "editor" : "viewer");
    if (access.page.kind === "database" || access.page.kind === "block") throw notFound();
    if (edit) assertUnlocked(access.page);
    return access;
  };
  const source = (userId: string, databaseId: string) => {
    const access = requirePageRole(db, userId, databaseId, "viewer");
    if (access.page.kind !== "database") throw notFound();
  };
  const authorizeExisting = (userId: string, node: ProseMirrorNode) => {
    if (!widgetKind(node)) throw notFound();
    for (const id of sourceIds(node)) source(userId, id);
  };

  function validate(userId: string, config: WidgetConfig) {
    if ("sources" in config) {
      // Check all permissions before examining any of the sources' configuration.
      for (const s of config.sources) source(userId, s.databaseId);
      if (new Set(config.sources.map(s => s.databaseId)).size !== config.sources.length) throw invalid("Duplicate calendar sources.");
      for (const s of config.sources) {
        const prop = calendarDateProp(listProperties(db, s.databaseId), s.propertyId);
        if (!prop || (s.propertyId !== null && prop.id !== s.propertyId)) throw invalid("Invalid calendar date property.");
      }
      return;
    }
    source(userId, config.databaseId);
    // listViews without an owner selects ordinary saved views, never local linked views.
    if (config.viewId !== null && !listViews(db, config.databaseId).some(v => v.id === config.viewId)) throw invalid("Source database view not found.");
    const props = listProperties(db, config.databaseId);
    const matches = (id: string, types: string[]) => props.some(p => p.id === id && types.includes(p.type));
    if (config.kind === "progressBar") {
      if (config.checkbox !== null ? !matches(config.checkbox, ["checkbox"]) : !props.some(p => p.type === "checkbox")) throw invalid("A checkbox property is required.");
    } else if (config.kind === "chart") {
      if (config.groupBy !== null && !matches(config.groupBy, groupTypes)) throw invalid("Unsupported chart grouping property.");
      if (config.measure !== "count" && !matches(config.measure, numberTypes)) throw invalid("Chart measure must be count or a numeric property.");
    } else if (config.kind === "quoteOfDay") {
      if (config.authorProp !== null && !matches(config.authorProp, authorTypes)) throw invalid("Unsupported quote author property.");
    }
  }

  const describe = (userId: string, blocks: BlockAddress[], block: BlockAddress) => {
    authorizeExisting(userId, block.node);
    const blockId = checkIdentity(blocks, block.node);
    const config = storedConfig(block.node);
    validate(userId, config);
    return { blockId, path: block.path, kind: config.kind, config };
  };
  const result = (userId: string, pageId: string, blockId: string) => {
    host(userId, pageId, true);
    const blocks = pageBlocks(readContent(app.collab, db, pageId));
    const matches = blocks.filter(b => b.node.attrs?.blockId === blockId);
    if (matches.length !== 1) throw conflict("Widget identity missing or ambiguous; list again.");
    return describe(userId, blocks, matches[0]!);
  };
  const record = (userId: string, pageId: string) => {
    recordAgentVersion(db, pageId, readContent(app.collab, db, pageId), userId);
    db.update(pages).set({ updatedAt: new Date(), updatedBy: userId }).where(eq(pages.id, pageId)).run();
  };

  app.get<{ Params: { id: string } }>("/:id/dashboard-widgets", async req => {
    const user = requireUser(req);
    const pageId = req.params.id;
    const target = host(user.id, pageId, false);
    const doc = readContent(app.collab, db, pageId);
    const blocks = pageBlocks(doc);
    return {
      revision: contentRevision(doc),
      topLevelBlockCount: doc.content?.length ?? 0,
      canEdit: !target.page.locked && atLeast(target.role, "editor"),
      blocks: blocks.flatMap<{ blockId: string | null; path: number[]; kind: WidgetKind; config: WidgetConfig | null; valid: boolean }>(block => {
        const kind = widgetKind(block.node);
        if (!kind) return [];
        let blockId: string | null;
        try {
          authorizeExisting(user.id, block.node);
          blockId = checkIdentity(blocks, block.node);
        } catch (err) {
          if (err instanceof HttpError) return [];
          throw err;
        }
        try {
          const config = storedConfig(block.node);
          validate(user.id, config);
          return [{ blockId, path: block.path, kind, config, valid: true as const }];
        } catch (err) {
          if (!(err instanceof HttpError)) throw err;
          if (err.statusCode === 404) return [];
          // Invalid saved references are explicit, not resolved to a different source/view.
          return [{ blockId, path: block.path, kind, config: null, valid: false as const }];
        }
      }),
    };
  });

  app.post<{ Params: { id: string } }>("/:id/dashboard-widgets", async req => {
    const user = requireUser(req);
    const pageId = req.params.id;
    const input = parseBody(widgetCreate, req.body);
    host(user.id, pageId, true);
    validate(user.id, input.config);
    const node: ProseMirrorNode = {
      type: input.config.kind,
      attrs: { ...nativeAttrs(input.config), blockId: input.blockId, ...(input.config.kind === "calendarBlock" ? { id: randomUUID() } : {}) },
    };
    let inserted = false;
    await insertPageBlock(app.collab, db, pageId, node, doc => {
      host(user.id, pageId, true);
      validate(user.id, input.config);
      const blocks = pageBlocks(doc);
      const matches = blocks.filter(b => b.node.attrs?.blockId === input.blockId);
      if (matches.length) {
        if (matches.length !== 1 || !widgetKind(matches[0]!.node)) throw conflict("Native block identity already in use.");
        authorizeExisting(user.id, matches[0]!.node);
        checkIdentity(blocks, matches[0]!.node);
        if (!isDeepStrictEqual(storedConfig(matches[0]!.node), input.config)) throw conflict("Widget identity already used with different configuration; list and reconcile.");
        return null;
      }
      if (input.expectedRevision !== contentRevision(doc)) throw conflict("Page content changed; list again before creating.");
      if (input.placement?.expectedRevision !== undefined && input.placement.expectedRevision !== input.expectedRevision) throw invalid("Placement and page revisions differ.");
      const index = placementIndex(doc, input.placement ? { ...input.placement, expectedRevision: input.expectedRevision } : undefined);
      inserted = true;
      return index;
    });
    if (inserted) record(user.id, pageId);
    return result(user.id, pageId, input.blockId);
  });

  app.patch<{ Params: { id: string } }>("/:id/dashboard-widgets", async req => {
    const user = requireUser(req);
    const pageId = req.params.id;
    const input = parseBody(widgetUpdate, req.body);
    host(user.id, pageId, true);
    if (Object.keys(input.config).length === 1 && !input.legacyPath) throw invalid("Supply a configuration change or explicitly adopt a legacy block.");
    let changed = false;
    await updatePageBlockAttributes(app.collab, db, pageId, doc => {
      host(user.id, pageId, true);
      if (input.expectedRevision !== contentRevision(doc)) throw conflict("Page content changed; list again before updating.");
      const blocks = pageBlocks(doc);
      const matches = blocks.filter(b => b.node.attrs?.blockId === input.blockId);
      let block: BlockAddress;
      if (input.legacyPath) {
        if (!widgetCreate.shape.blockId.safeParse(input.blockId).success) throw invalid("Adoption requires a new native UUID.");
        if (matches.length) throw conflict("Native block identity already in use.");
        const located = blocks.find(b => isDeepStrictEqual(b.path, input.legacyPath));
        if (!located || nativeId(located.node) !== null) throw conflict("Legacy widget locator is stale or already addressed.");
        block = located;
      } else {
        if (matches.length !== 1) throw conflict("Widget identity missing or ambiguous; list again.");
        block = matches[0]!;
      }
      authorizeExisting(user.id, block.node);
      checkIdentity(blocks, block.node);
      const current = storedConfig(block.node);
      if (current.kind !== input.config.kind) throw invalid("Widget kind cannot change.");
      const next = parseBody(widgetConfig, { ...current, ...input.config });
      validate(user.id, next);
      const previousFields: Record<string, unknown> = { ...current };
      const nextFields: Record<string, unknown> = { ...next };
      const attrs: Record<string, unknown> = {};
      for (const key of Object.keys(input.config)) {
        if (key === "kind" || isDeepStrictEqual(previousFields[key], nextFields[key])) continue;
        if (key === "sources" && "sources" in next) {
          const old = sourceRecords(block.node);
          attrs.sources = next.sources.map(s => ({ ...old.find(o => o.databaseId === s.databaseId), ...s }));
        } else attrs[nativeKey(key)] = nextFields[key];
      }
      if (input.legacyPath) attrs.blockId = input.blockId;
      changed = Object.keys(attrs).length > 0;
      return changed ? { path: block.path, attrs } : null;
    });
    if (changed) record(user.id, pageId);
    return result(user.id, pageId, input.blockId);
  });
};
