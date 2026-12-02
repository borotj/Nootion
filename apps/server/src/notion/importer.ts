import fs from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import {
  atLeast,
  CUSTOM_ICON_PREFIX,
  DESCRIPTION_MAX,
  ICON_MAX_BYTES,
  NOTION_DETAILS_MAX,
  OPTION_COLORS,
  STATUS_GROUPS,
  normalizeOptions,
  t,
  type StatusGroup,
  type NotionImportDetail,
  type NotionImportJob,
  type CalcFunction,
  type CellValue,
  type DatabaseProperty,
  type PropertyConfig,
  type PropertyType,
  type SelectOption,
} from "@nootion/shared";
import type { Db } from "../db/index.js";
import { attachments, customIcons, databaseProperties, databaseViews, notionLinks, notionPropertyLinks, pages, users } from "../db/schema.js";
import { imageExtension } from "../images.js";
import { iconsDir } from "../routes/icons.js";
import { fileStore, holdFiles } from "../files.js";
import type { Collab, ProseMirrorNode } from "../collab.js";
import { checkFormula, listProperties } from "../databases.js";
import { nextPosition } from "../pages.js";
import { getPageRole } from "../permissions.js";
import { ImportGuard, ImportWriteConflict, complete, type ImportTarget } from "./import-guard.js";
import { decideImportMutation, importFingerprint, type ImportConflictReason } from "./provenance.js";
import {
  NotionClient,
  type NotionDatabase,
  type NotionIcon,
  type NotionPage,
  type NotionPropertySchema,
  type NotionPropertyValue,
  type Parent,
} from "./api.js";
import { blocksToDoc, fileName, plainText, type BlockTree } from "./blocks.js";
import { FormulaTranslationError, translateFormula } from "./formula.js";

export type ImportJob = NotionImportJob & { userId: string };

export interface ImportOptions {
  db: Db;
  collab: Collab;
  client: NotionClient;
  dataDir: string;
  maxFileBytes: number;
  /** Hosts files may be downloaded from (Notion's storage); other files stay links. */
  fileHosts: (url: URL) => boolean;
  workspaceId: string;
  /** Where top-level Notion pages go: a page of the space, or its root. */
  parentId: string | null;
  userId: string;
  job: ImportJob;
  /** Reconsider source units without replacing local edits or existing collaborative content. */
  refresh?: boolean;
  /** Progress lines for the server's log. */
  log?: (message: string, data?: Record<string, unknown>) => void;
}

type Item = { kind: "page"; page: NotionPage } | { kind: "database"; database: NotionDatabase } | { kind: "row"; page: NotionPage; databaseId: string };

const NUMBER_FORMATS: Record<string, string> = {
  dollar: "USD",
  canadian_dollar: "CAD",
  euro: "EUR",
  pound: "GBP",
  yen: "JPY",
  ruble: "RUB",
  rupee: "INR",
  won: "KRW",
  yuan: "CNY",
  real: "BRL",
  lira: "TRY",
  rupiah: "IDR",
  franc: "CHF",
  hong_kong_dollar: "HKD",
  new_zealand_dollar: "NZD",
  krona: "SEK",
  norwegian_krone: "NOK",
  mexican_peso: "MXN",
  rand: "ZAR",
  new_taiwan_dollar: "TWD",
  danish_krone: "DKK",
  zloty: "PLN",
  baht: "THB",
  forint: "HUF",
  koruna: "CZK",
  shekel: "ILS",
  chilean_peso: "CLP",
  philippine_peso: "PHP",
  dirham: "AED",
  colombian_peso: "COP",
  riyal: "SAR",
  ringgit: "MYR",
  leu: "RON",
  argentine_peso: "ARS",
  uruguayan_peso: "UYU",
  singapore_dollar: "SGD",
};

const ROLLUP_FUNCTIONS: Record<string, CalcFunction | "show_original"> = {
  show_original: "show_original",
  count: "count_all",
  count_values: "count_values",
  unique: "count_unique",
  empty: "count_empty",
  not_empty: "count_not_empty",
  percent_empty: "percent_empty",
  percent_not_empty: "percent_not_empty",
  sum: "sum",
  average: "average",
  median: "median",
  min: "min",
  max: "max",
  range: "range",
  earliest_date: "earliest",
  latest_date: "latest",
  date_range: "date_range",
  checked: "checked",
  unchecked: "unchecked",
  percent_checked: "percent_checked",
  percent_unchecked: "percent_unchecked",
};

/** Notion's ids, with or without dashes, in one form. */
export const normId = (id: string) => id.replace(/-/g, "").toLowerCase();

const colorOf = (c: string): SelectOption["color"] => ((OPTION_COLORS as readonly string[]).includes(c) ? (c as SelectOption["color"]) : "gray");
const toOptions = (options: { id: string; name: string; color: string }[] = []): SelectOption[] =>
  options.filter((o) => o.name.trim()).map((o) => ({ id: (o.id || randomUUID()).slice(0, 64), name: o.name.trim().slice(0, 100), color: colorOf(o.color) }));

/**
 * Category of each option of a Notion status column, by option id. Notion always has three groups,
 * in workflow order (To-do, In progress, Complete), whose names depend on the language.
 */
export function statusGroups(status: NotionPropertySchema["status"]): Map<string, StatusGroup> {
  const out = new Map<string, StatusGroup>();
  const byName: Record<string, StatusGroup> = { "to-do": "todo", "to do": "todo", "in progress": "in_progress", complete: "done", done: "done" };
  (status?.groups ?? []).forEach((g, i) => {
    const group = byName[g.name.trim().toLowerCase()] ?? STATUS_GROUPS[Math.min(i, STATUS_GROUPS.length - 1)]!;
    for (const id of g.option_ids ?? []) out.set(id, group);
  });
  return out;
}

/** A Notion status column's options, with their categories. */
const toStatusOptions = (status: NotionPropertySchema["status"]): SelectOption[] => {
  const groups = statusGroups(status);
  return normalizeOptions(
    "status",
    toOptions(status?.options).map((o) => ({ ...o, group: groups.get(o.id) ?? "todo" })),
  );
};

const emojiOf = (icon: NotionIcon) => (icon?.type === "emoji" ? icon.emoji : null);

/**
 * Imports every page and database shared with a Notion integration into a space.
 * Reimports preserve historical identities and only apply mutations with a trustworthy local precondition.
 */
export async function runNotionImport(o: ImportOptions): Promise<void> {
  const { db, client, job } = o;
  const report = job.report;
  const guard = new ImportGuard(db, o.collab, o.workspaceId, o.userId, !!o.refresh);
  const touched = new Set<string>();
  report.details ??= {};
  // What was imported differently: counted once per page, column, block or file, and listed for the report.
  const noted = new Set<string>();
  const note = (what: string, detail?: NotionImportDetail) => {
    if (detail) {
      const key = JSON.stringify([what, detail.where, detail.item ?? "", detail.info ?? "", detail.url ?? ""]);
      if (noted.has(key)) return;
      noted.add(key);
      const list = (report.details[what] ??= []);
      if (list.length < NOTION_DETAILS_MAX) list.push(detail);
    }
    report.notes[what] = (report.notes[what] ?? 0) + 1;
  };
  const log = o.log ?? (() => {});
  const step = (phase: string, total: number) => {
    log(`Notion import: ${phase}`, { total });
    Object.assign(job, { phase, done: 0, total });
  };

  // --- 1. What the integration can see ---------------------------------------------------------
  step("discover", 0);
  const found = (await client.search()).filter((x) => !x.archived && !x.in_trash);
  const items = new Map<string, Item>();
  for (const x of found) {
    const id = normId(x.id);
    if (items.has(id)) throw new Error("Ambiguous Notion source identity");
    if (x.object === "database") items.set(id, { kind: "database", database: x });
    else if (x.parent.type !== "database_id") items.set(id, { kind: "page", page: x });
  }
  log("Notion import: shared with the integration", { found: found.length, items: items.size });
  // Rows come from their database, in its order (search doesn't return rows of databases it can't see anyway).
  const rowsByDb = new Map<string, NotionPage[]>();
  const databases = [...items.values()].filter((i): i is Extract<Item, { kind: "database" }> => i.kind === "database");
  step("databases", databases.length);
  for (const { database } of databases) {
    // Wikis and nested databases can list databases among their entries: those come from the search.
    const rows = (await client.queryDatabase(database.id)).filter((r) => r.object === "page" && !r.archived && !r.in_trash);
    rowsByDb.set(normId(database.id), rows);
    for (const row of rows) {
      const id = normId(row.id);
      if (items.has(id) || row.parent.type !== "database_id" || normId(row.parent.database_id) !== normId(database.id)) {
        throw new Error("Ambiguous Notion row identity");
      }
      items.set(id, { kind: "row", page: row, databaseId: normId(database.id) });
    }
    job.done++;
  }

  // Notion people, by id, for person columns: matched to Nootion accounts by email.
  const emails = new Map<string, string>();
  try {
    for (const u of await client.users()) if (u.person?.email) emails.set(u.id, u.person.email.toLowerCase());
  } catch {
    // The integration may not be allowed to read users: emails in the values are used instead.
  }
  const accounts = new Map(
    db
      .select({ id: users.id, email: users.email })
      .from(users)
      .all()
      .map((u) => [u.email.toLowerCase(), u.id]),
  );
  const personId = (u: { id: string; person?: { email?: string } } | undefined) => {
    const email = u?.person?.email?.toLowerCase() ?? (u ? emails.get(u.id) : undefined);
    return email ? (accounts.get(email) ?? null) : null;
  };

  // Parent of each item among the imported ones. Pages inside a block (a column, a toggle) belong to that block's page.
  const blockParents = new Map<string, Parent>();
  const parentOf = async (parent: Parent): Promise<string | null> => {
    for (let p = parent, hops = 0; hops < 50; hops++) {
      if (p.type === "page_id") return items.has(normId(p.page_id)) ? normId(p.page_id) : null;
      if (p.type === "database_id") return items.has(normId(p.database_id)) ? normId(p.database_id) : null;
      if (p.type !== "block_id") return null;
      const id = normId(p.block_id);
      if (items.has(id)) return id;
      let next = blockParents.get(id);
      if (!next) {
        try {
          next = (await client.block(p.block_id)).parent;
        } catch {
          return null;
        }
        blockParents.set(id, next);
      }
      p = next;
    }
    return null;
  };

  // --- 2. Pages, databases and rows: created, or found from a previous import ----------------
  // Do not filter trash or join away missing targets: historical links are tombstones.
  const target = new Map<string, ImportTarget>();
  const titleOf = (item: Item) => (item.kind === "database" ? plainText(item.database.title) : pageTitle(item.page));
  // Who last edited a page in Notion, when they have an account here.
  const lastEditor = (item: Item) => (item.kind !== "database" && personId(item.page.last_edited_by)) || null;
  const editedAt = (item: Item) => (item.kind === "database" ? item.database.last_edited_time : item.page.last_edited_time);
  const conflict = (id: string, unit: string, reason: ImportConflictReason) =>
    note("conflict", { where: items.has(id) ? titleOf(items.get(id)!) || t("common.untitled") : t("common.untitled"), item: unit, info: reason });
  const attempt = (p: ImportTarget, unit: "metadata" | "cells" | "content", revision: string, sourceComplete = true) => {
    const decision = guard.decision(p, unit, revision, sourceComplete);
    if (decision.action === "conflict") conflict(p.key, unit, decision.reason);
    return decision.action === "apply";
  };
  const onConflict = (p: ImportTarget, unit: string, error: unknown) => {
    if (!(error instanceof ImportWriteConflict)) throw error;
    conflict(p.key, unit, error.reason);
  };

  // Parents first, so children can be placed under them.
  const parents = new Map<string, string | null>();
  for (const [id, item] of items)
    parents.set(id, item.kind === "row" ? item.databaseId : await parentOf(item.kind === "database" ? item.database.parent : item.page.parent));
  // Only rows live inside a database: a page or database placed in one (a wiki) goes next to it.
  for (const [id, item] of items) {
    if (item.kind === "row") continue;
    let p = parents.get(id) ?? null;
    for (let hops = 0; p && items.get(p)?.kind === "database" && hops < 100; hops++) p = parents.get(p) ?? null;
    parents.set(id, p);
  }
  const depth = (id: string): number => {
    let d = 0;
    for (let p = parents.get(id); p && d < 100; p = parents.get(p)) d++;
    return d;
  };
  const ordered = [...items.keys()].sort((a, b) => depth(a) - depth(b));
  step("pages", ordered.length);
  const rowIndex = new Map<string, number>();
  for (const rows of rowsByDb.values()) rows.forEach((r, i) => rowIndex.set(normId(r.id), i));

  for (const id of ordered) {
    const item = items.get(id)!;
    job.done++;
    const sourceTitle = item.kind === "database" ? item.database.title : Object.values(item.page.properties ?? {}).find((p) => p.type === "title")?.title;
    if (!Array.isArray(sourceTitle) || !editedAt(item)) {
      conflict(id, "metadata", "incomplete_source");
      continue;
    }
    const title = titleOf(item).slice(0, 500);
    const icon = emojiOf(item.kind === "database" ? item.database.icon : item.page.icon);
    const description = item.kind === "database" ? plainText(item.database.description).slice(0, DESCRIPTION_MAX) : undefined;
    const parentNotion = parents.get(id);
    const parent = parentNotion ? target.get(parentNotion) : undefined;
    if (parentNotion && (!parent || guard.reason(parent, false))) {
      conflict(id, "metadata", "unavailable");
      continue;
    }
    const parentId = parent?.id ?? o.parentId;
    const link = guard.link(id);
    if (link) {
      const existing = guard.page(link.pageId);
      const p: ImportTarget = { key: id, id: link.pageId, title: existing?.title ?? title, parentId, kind: item.kind, isNew: false };
      const reason = guard.reason(p, false);
      if (reason) {
        conflict(id, "metadata", reason);
        continue;
      }
      target.set(id, p);
    } else {
      if (!guard.canCreate(parentId, item.kind)) {
        conflict(id, "metadata", "unavailable");
        continue;
      }
      const pageId = randomUUID();
      const created = item.kind === "database" ? item.database.created_time : item.page.created_time;
      db.transaction(() => {
        if (!guard.canCreate(parentId, item.kind) || guard.link(id)) throw new ImportWriteConflict("unavailable");
        db.insert(pages).values({
          id: pageId, workspaceId: o.workspaceId, parentId, kind: item.kind, title, icon, description,
          position: item.kind === "row" ? rowIndex.get(id)! : nextPosition(db, o.workspaceId, parentId),
          createdBy: (item.kind !== "database" && personId(item.page.created_by)) || o.userId,
          createdAt: new Date(created), updatedAt: new Date(editedAt(item)), updatedBy: lastEditor(item),
          props: item.kind === "row" ? {} : null,
        }).run();
        if (item.kind === "database") {
          db.insert(databaseViews).values({ id: randomUUID(), databaseId: pageId, name: t("view.defaultTable"), type: "table", position: 0 }).run();
        }
        db.insert(notionLinks).values({ workspaceId: o.workspaceId, notionId: id, pageId, provenance: guard.initial(guard.page(pageId)!) }).run();
      });
      target.set(id, { key: id, id: pageId, title, parentId, kind: item.kind, isNew: true });
      report[item.kind === "database" ? "databases" : item.kind === "row" ? "rows" : "pages"]++;
    }
  }
  for (let i = databases.length - 1; i >= 0; i--) {
    const key = normId(databases[i].database.id);
    if (!target.has(key)) {
      rowsByDb.delete(key);
      databases.splice(i, 1);
    }
  }
  const targetByNativeId = new Map([...target.values()].map((p) => [p.id, p]));
  const pageFor = (notionId: string) => {
    const x = target.get(normId(notionId));
    return x && !guard.reason(x, false) ? { id: x.id, title: guard.page(x.id)!.title } : null;
  };
  // For the report: what a page is called ("Database › Row" for a row) and where it is in Notion.
  const nameFor = (id: string): string => {
    const item = items.get(id);
    const title = target.get(id)?.title || t("common.untitled");
    return item?.kind === "row" ? `${nameFor(item.databaseId)} › ${title}` : title;
  };
  const urlFor = (id: string): string => {
    const item = items.get(id);
    const url = item?.kind === "database" ? item.database.url : item?.page.url;
    return url || `https://www.notion.so/${id}`;
  };
  const at = (id: string, more: Omit<NotionImportDetail, "where" | "url"> = {}, blockId?: string): NotionImportDetail => ({
    where: nameFor(id),
    ...Object.fromEntries(Object.entries(more).filter(([, v]) => v)),
    url: blockId ? `${urlFor(id).split("#")[0]}#${normId(blockId)}` : urlFor(id),
  });

  // --- 3. Columns -----------------------------------------------------------------------------
  // Notion column id → Nootion column, per database.
  const columns = new Map<string, Map<string, DatabaseProperty>>();
  // Formulas kept as values: Notion column id → type of the values.
  const snapshots = new Map<string, Map<string, PropertyType>>();
  const existingColumns = (dbId: string) =>
    new Map(db.select().from(notionPropertyLinks).where(eq(notionPropertyLinks.databaseId, dbId)).all().map((l) => [l.notionPropertyId, l]));
  const propertyFingerprint = (p: DatabaseProperty) =>
    importFingerprint({ name: p.name, type: p.type, config: p.config, position: p.position });
  const pendingTwins = new Map<string, { owner: ImportTarget; revision: string }>();
  const propertyFor = (dbId: string, id: string) => listProperties(db, dbId).find((p) => p.id === id);
  const saveColumn = (dbId: string, source: NotionPropertySchema, name: string, type: PropertyType, config: PropertyConfig, position: number): DatabaseProperty | undefined => {
    const owner = targetByNativeId.get(dbId)!;
    const dbItem = items.get(owner.key)!;
    const label = "schema: " + source.name;
    const known = existingColumns(dbId).get(source.id);
    const current = known ? propertyFor(dbId, known.propertyId) : undefined;
    const reason = guard.reason(owner);
    const revision = importFingerprint({ source, type, config });
    const dual = type === "relation" && !!source.relation?.dual_property?.synced_property_id;
    const sourceComplete = !!source.id && !!source.name && !!source.type &&
      (source.type !== "select" || Array.isArray(source.select?.options)) &&
      (source.type !== "multi_select" || Array.isArray(source.multi_select?.options)) &&
      (source.type !== "status" || Array.isArray(source.status?.options));
    if (!sourceComplete) {
      conflict(owner.key, label, "incomplete_source");
      return;
    }
    if (known && !current) {
      conflict(owner.key, label, "unavailable");
      return;
    }
    if (known && current) {
      // Never convert a local property type or rebind a relation to a different database.
      if (current.type !== type || (type === "relation" && current.config.databaseId !== config.databaseId)) {
        conflict(owner.key, label, "local_edit");
        return;
      }
      const state = known.provenance;
      if (!state) {
        // Historical links remain usable as identities for new rows, not as permission to modify schema.
        if (o.refresh || guard.link(owner.key)?.notionEditedAt !== editedAt(dbItem)) conflict(owner.key, label, "legacy");
        return current;
      }
      const decision = decideImportMutation({
        target: reason ? { status: "blocked", reason } : { status: "existing", state, current: propertyFingerprint(current) },
        sourceRevision: revision, sourceComplete, refresh: !!o.refresh, mode: "transactional",
      });
      if (decision.action === "skip") {
        if (state.baseline === propertyFingerprint(current)) return current;
        conflict(owner.key, label, "local_edit");
        return;
      }
      if (decision.action !== "apply") {
        if (decision.action === "conflict") conflict(owner.key, label, decision.reason);
        return;
      }
      if (type === "relation" && current.config.twinPropertyId && !dual) {
        conflict(owner.key, label, "incomplete_source");
        return;
      }
      const merged: PropertyConfig = { ...current.config, ...config };
      if (config.options) {
        // Do not delete options still used by local rows.
        const incoming = new Map(config.options.map((x) => [x.id, x]));
        const ids = new Set((current.config.options ?? []).map((x) => x.id));
        merged.options = normalizeOptions(type, [...(current.config.options ?? []).map((x) => incoming.get(x.id) ?? x), ...config.options.filter((x) => !ids.has(x.id))]);
      }
      const next = { ...current, name, config: merged };
      db.transaction(() => {
        if (guard.reason(owner) || propertyFingerprint(propertyFor(dbId, current.id)!) !== state.baseline) throw new ImportWriteConflict("local_edit");
        db.update(databaseProperties).set({ name, config: merged }).where(eq(databaseProperties.id, current.id)).run();
        const baseline = propertyFingerprint(propertyFor(dbId, current.id)!);
        db.update(notionPropertyLinks).set({ provenance: dual ? { status: "pending", baseline } : complete(baseline, revision) })
          .where(eq(notionPropertyLinks.propertyId, current.id)).run();
      });
      if (dual) pendingTwins.set(current.id, { owner, revision });
      if (propertyFingerprint(next) !== propertyFingerprint(current)) touched.add(owner.key);
      return next;
    }
    if (reason || !guard.link(owner.key)?.provenance) {
      conflict(owner.key, label, reason ?? "legacy");
      return;
    }
    if (type === "title" && listProperties(db, dbId).some((p) => p.type === "title")) {
      conflict(owner.key, label, "local_edit");
      return;
    }
    const id = randomUUID();
    const next: DatabaseProperty = { id, name, type, config, position };
    db.transaction(() => {
      if (guard.reason(owner) || existingColumns(dbId).has(source.id)) throw new ImportWriteConflict("unavailable");
      db.insert(databaseProperties).values({ id, databaseId: dbId, name, type, config, position }).run();
      const baseline = propertyFingerprint(propertyFor(dbId, id)!);
      db.insert(notionPropertyLinks).values({ propertyId: id, databaseId: dbId, notionPropertyId: source.id, provenance: dual ? { status: "pending", baseline } : complete(baseline, revision) }).run();
    });
    if (dual) pendingTwins.set(id, { owner, revision });
    touched.add(owner.key);
    return next;
  };
  const putColumn = (cols: Map<string, DatabaseProperty>, dbId: string, p: NotionPropertySchema, type: PropertyType, config: PropertyConfig) => {
    try {
      const saved = saveColumn(dbId, p, p.name.slice(0, 100), type, config, nextColumn(dbId));
      if (saved) cols.set(p.id, saved);
    } catch (error) {
      onConflict(targetByNativeId.get(dbId)!, "schema: " + p.name, error);
    }
  };

  const schemaOf = (d: NotionDatabase) => Object.values(d.properties).sort((a, b) => Number(b.type === "title") - Number(a.type === "title"));
  const position = new Map<string, number>();
  const nextColumn = (dbId: string) => {
    const n = position.get(dbId) ?? Math.max(-1, ...listProperties(db, dbId).map((p) => p.position)) + 1;
    position.set(dbId, n + 1);
    return n;
  };

  // Plain columns first, then relations (they need the other databases), rollups (they need relations) and formulas.
  for (const { database } of databases) {
    const dbId = target.get(normId(database.id))!.id;
    const cols = new Map<string, DatabaseProperty>();
    columns.set(normId(database.id), cols);
    snapshots.set(normId(database.id), new Map());
    for (const p of schemaOf(database)) {
      const plain = plainColumn(p, (what, info) => note(what, at(normId(database.id), { item: p.name, info })));
      if (!plain) continue;
      putColumn(cols, dbId, p, plain.type, plain.config);
    }
  }
  for (const { database } of databases) {
    const dbId = target.get(normId(database.id))!.id;
    for (const p of schemaOf(database)) {
      if (p.type !== "relation" || !p.relation) continue;
      const other = target.get(normId(p.relation.database_id));
      if (!other || items.get(normId(p.relation.database_id))?.kind !== "database") {
        note("relationNotShared", at(normId(database.id), { item: p.name }));
        continue;
      }
      if (!guard.reason(other, false)) putColumn(columns.get(normId(database.id))!, dbId, p, "relation", { databaseId: other.id });
    }
  }
  // Two-way relations: each side points to the other.
  for (const { database } of databases) {
    for (const p of schemaOf(database)) {
      const twin = p.relation?.dual_property?.synced_property_id;
      const mine = columns.get(normId(database.id))!.get(p.id);
      if (!twin || !mine) continue;
      const plan = pendingTwins.get(mine.id);
      if (!plan) continue;
      const theirs = columns.get(normId(p.relation!.database_id))?.get(twin) ?? columns.get(normId(p.relation!.database_id))?.get(decodeURIComponent(twin));
      const other = target.get(normId(p.relation!.database_id));
      if (!theirs || !other || guard.reason(other, false)) {
        conflict(plan.owner.key, "schema: " + p.name, "incomplete_source");
        continue;
      }
      try {
        db.transaction(() => {
          const current = propertyFor(plan.owner.id, mine.id);
          const link = existingColumns(plan.owner.id).get(p.id);
          if (guard.reason(plan.owner) || guard.reason(other, false) || !current || !propertyFor(other.id, theirs.id) ||
              link?.provenance?.status !== "pending" || link.provenance.baseline !== propertyFingerprint(current)) throw new ImportWriteConflict("local_edit");
          const config = { ...current.config, twinPropertyId: theirs.id };
          db.update(databaseProperties).set({ config }).where(eq(databaseProperties.id, mine.id)).run();
          db.update(notionPropertyLinks).set({ provenance: complete(propertyFingerprint(propertyFor(plan.owner.id, mine.id)!), plan.revision) })
            .where(eq(notionPropertyLinks.propertyId, mine.id)).run();
          mine.config = config;
        });
      } catch (error) {
        onConflict(plan.owner, "schema: " + p.name, error);
      }
    }
  }
  const propsOf = (dbNotionId: string) => {
    const d = items.get(dbNotionId);
    return d?.kind === "database" ? Object.values(d.database.properties) : [];
  };
  // A column of the database, or for current.prop(…) a column of a database it is related to.
  const nameOf = (dbNotionId: string) => (notionPropId: string, related: boolean) => {
    const own = propsOf(dbNotionId);
    const sources = related ? [...own.flatMap((p) => (p.type === "relation" && p.relation ? [propsOf(normId(p.relation.database_id))] : [])), own] : [own];
    for (const props of sources) {
      const name = props.find((p) => p.id === notionPropId)?.name;
      if (name !== undefined) return name;
    }
    return undefined;
  };
  for (const { database } of databases) {
    const key = normId(database.id);
    const dbId = target.get(key)!.id;
    const cols = columns.get(key)!;
    for (const p of schemaOf(database)) {
      if (p.type === "rollup" && p.rollup) {
        const relation = cols.get(p.rollup.relation_property_id);
        const relSchema = Object.values(database.properties).find((x) => x.id === p.rollup!.relation_property_id);
        const targetCols = relSchema?.relation ? columns.get(normId(relSchema.relation.database_id)) : undefined;
        const targetProp = targetCols?.get(p.rollup.rollup_property_id);
        const fn = ROLLUP_FUNCTIONS[p.rollup.function];
        const source = `${p.rollup.relation_property_name} › ${p.rollup.rollup_property_name}`;
        if (!relation || !targetProp || targetProp.type === "rollup" || targetProp.type === "relation") {
          note("rollup", at(key, { item: p.name, info: source }));
          continue;
        }
        if (!fn) note("rollupFunction", at(key, { item: p.name, info: `${source} (${p.rollup.function})` }));
        putColumn(cols, dbId, p, "rollup", { relationPropertyId: relation.id, targetPropertyId: targetProp.id, rollupFunction: fn ?? "show_original" });
      }
    }
    // Formulas may use each other: added in rounds, each one once the columns it uses exist.
    let pending = schemaOf(database).filter((p) => p.type === "formula");
    const reasons = new Map<string, string>();
    for (let progress = true; pending.length && progress;) {
      progress = false;
      for (const p of [...pending]) {
        try {
          const expression = translateFormula(p.formula?.expression ?? "", nameOf(key));
          checkFormula(listProperties(db, dbId), null, expression);
          putColumn(cols, dbId, p, "formula", { expression });
          pending = pending.filter((x) => x !== p);
          progress = true;
        } catch (e) {
          reasons.set(p.id, e instanceof Error ? e.message : String(e));
          // Nootion has no equivalent: no point trying again.
          if (e instanceof FormulaTranslationError) {
            pending = pending.filter((x) => x !== p);
            snapshot(p);
          }
        }
      }
    }
    pending.forEach(snapshot);

    // Kept as values, typed after the first one.
    function snapshot(p: NotionPropertySchema) {
      const sample = rowsByDb
        .get(key)
        ?.map((r) => r.properties[p.name]?.formula)
        .find((f) => f && f[f.type] !== null && f[f.type] !== undefined);
      const type: PropertyType = sample?.type === "number" ? "number" : sample?.type === "boolean" ? "checkbox" : sample?.type === "date" ? "date" : "text";
      report.formulas.push({ database: nameFor(key), name: p.name, reason: reasons.get(p.id) ?? "", url: urlFor(key) });
      snapshots.get(key)!.set(p.id, type);
      putColumn(cols, dbId, p, type, {});
    }
  }

  // --- 4. Row values -----------------------------------------------------------------------------
  const allRows = [...items.entries()].filter((e): e is [string, Extract<Item, { kind: "row" }>] => e[1].kind === "row");
  step("rows", allRows.length);
  for (const [id, item] of allRows) {
    const row = target.get(id)!;
    if (row.changed) {
      const d = items.get(item.databaseId) as Extract<Item, { kind: "database" }>;
      const cols = columns.get(item.databaseId)!;
      const values: Record<string, CellValue> = {};
      for (const [name, value] of Object.entries(item.page.properties)) {
        const schema = d.database.properties[name];
        const prop = schema && cols.get(schema.id);
        if (!schema || !prop || prop.type === "title") continue;
        const v = await cellValue(schema, value, prop, {
          snapshot: snapshots.get(item.databaseId)!.get(schema.id),
          relationIds: async () =>
            value.has_more
              ? (await client.propertyItems(item.page.id, value.id)).flatMap((x) => (x.relation ? [x.relation.id] : []))
              : (value.relation ?? []).map((r) => r.id),
          rowFor: (notionId) => {
            const x = items.get(normId(notionId));
            return x?.kind === "row" ? target.get(normId(notionId))!.id : null;
          },
          personId,
          saveFile: (url, name) => saveFile(row.id, url, name),
          addOption: (o) => {
            prop.config = { ...prop.config, options: [...(prop.config.options ?? []), o] };
            db.update(databaseProperties).set({ config: prop.config }).where(eq(databaseProperties.id, prop.id)).run();
          },
          note: (what, info) => note(what, at(id, { item: name, info })),
        });
        if (v !== null && v !== undefined && !(Array.isArray(v) && !v.length)) values[prop.id] = v;
      }
      db.update(pages).set({ props: values }).where(eq(pages.id, row.id)).run();
    }
    job.done++;
  }
  // ID columns: rows Notion gave no number get the next ones.
  for (const { database } of databases) assignUniqueIds(db, target.get(normId(database.id))!.id);

  // --- 5. Page contents --------------------------------------------------------------------------
  async function saveFile(pageId: string, url: string, name: string) {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return null;
    }
    if (!o.fileHosts(parsed)) return null;
    const file = await client.download(url, o.maxFileBytes);
    if (!file) return null;
    const id = randomUUID();
    await fileStore(o.dataDir).putBuffer(id, file.data, file.type);
    const filename = name.replace(/[\\/\r\n]/g, "_").slice(0, 255) || "file";
    db.insert(attachments).values({ id, pageId, filename, mimeType: file.type, size: file.data.length, createdBy: o.userId }).run();
    report.files++;
    return { url: `/api/attachments/${id}`, name: filename, size: file.data.length, mimeType: file.type };
  }

  const loadBlocks = async (blockId: string): Promise<BlockTree[]> => {
    const blocks: BlockTree[] = await client.blockChildren(blockId);
    for (const b of blocks) {
      // Subpages and databases are imported on their own.
      if (b.has_children && b.type !== "child_page" && b.type !== "child_database") b.children = await loadBlocks(b.id);
    }
    return blocks;
  };

  // Image icons become icons of the server, shared by everyone, as if uploaded; the same image is stored once.
  const iconByHash = new Map<string, string>();
  const hashOf = (data: Buffer) => createHash("sha256").update(data).digest("hex");
  for (const known of db.select().from(customIcons).all()) {
    try {
      iconByHash.set(hashOf(fs.readFileSync(path.join(iconsDir(o.dataDir), path.basename(known.file)))), known.id);
    } catch {
      // A missing file: that icon can't be reused.
    }
  }
  async function saveIcon(icon: NotionIcon, name: string): Promise<string | null> {
    const raw =
      icon?.type === "file" ? icon.file?.url : icon?.type === "external" ? icon.external?.url : icon?.type === "custom_emoji" ? icon.custom_emoji?.url : null;
    if (!raw) return null;
    let url: URL;
    try {
      url = new URL(raw, "https://www.notion.so");
    } catch {
      return null;
    }
    // Only from Notion's storage, like the other files.
    if (!o.fileHosts(url)) return null;
    const file = await client.download(url.href, ICON_MAX_BYTES);
    const ext = file && imageExtension(file.data);
    if (!file || !ext) return null;
    const hash = hashOf(file.data);
    const known = iconByHash.get(hash);
    if (known) return CUSTOM_ICON_PREFIX + known;
    const id = randomUUID();
    fs.mkdirSync(iconsDir(o.dataDir), { recursive: true });
    fs.writeFileSync(path.join(iconsDir(o.dataDir), id + ext), file.data);
    db.insert(customIcons)
      .values({ id, name: name.slice(0, 100) || t("icon.custom"), file: id + ext, createdBy: o.userId })
      .run();
    iconByHash.set(hash, id);
    return CUSTOM_ICON_PREFIX + id;
  }

  // Notion-hosted covers are copied (their links expire); image links and Notion's own gallery stay links.
  for (const [id, item] of items) {
    const page = target.get(id)!;
    const cover = item.kind === "database" ? item.database.cover : item.page.cover;
    if (!page.changed) continue;
    const notionIcon = item.kind === "database" ? item.database.icon : item.page.icon;
    if (notionIcon && notionIcon.type !== "emoji") {
      const icon = await saveIcon(notionIcon, page.title);
      if (icon) db.update(pages).set({ icon }).where(eq(pages.id, page.id)).run();
      else note("icon", at(id, { info: iconName(notionIcon) }));
    }
    let value: string | null = null;
    if (cover?.type === "file" && cover.file?.url) value = (await saveFile(page.id, cover.file.url, fileName(cover.file.url)))?.url ?? null;
    else if (cover?.type === "external" && cover.external?.url) {
      const url = cover.external.url.startsWith("/") ? `https://www.notion.so${cover.external.url}` : cover.external.url;
      value = /^https?:\/\/\S+$/.test(url) && url.length <= 2048 ? url : null;
    }
    if (cover && !value) note("cover", at(id, { info: fileName(cover.type === "file" ? (cover.file?.url ?? "") : (cover.external?.url ?? ""), "") }));
    db.update(pages).set({ cover: value }).where(eq(pages.id, page.id)).run();
  }

  // Synced blocks, by the Notion id of their original: the hidden page holding their content (synced-blocks.ts), kept
  // from one import to the next. A copy whose original isn't imported (in a page left out) becomes the original.
  const synced = new Map<string, { id: string; made: boolean; fallback?: { hostId: string; content: ProseMirrorNode[] } }>();
  const placeSynced = async (key: string, entry: { id: string }, hostId: string, content: ProseMirrorNode[]) => {
    const host = db.select({ workspaceId: pages.workspaceId }).from(pages).where(eq(pages.id, hostId)).get()!;
    const exists = db
      .select({ id: pages.id })
      .from(pages)
      .where(and(eq(pages.id, entry.id), eq(pages.kind, "block")))
      .get();
    if (exists) db.update(pages).set({ parentId: hostId, workspaceId: host.workspaceId, deletedAt: null }).where(eq(pages.id, entry.id)).run();
    else db.insert(pages).values({ id: entry.id, workspaceId: host.workspaceId, parentId: hostId, kind: "block", title: "", createdBy: o.userId }).run();
    await writeContent(o.collab, db, entry.id, { type: "doc", content: content.length ? content : [{ type: "paragraph" }] });
    db.insert(notionLinks)
      .values({ workspaceId: o.workspaceId, notionId: key, pageId: entry.id, notionEditedAt: null })
      .onConflictDoUpdate({ target: [notionLinks.workspaceId, notionLinks.notionId], set: { pageId: entry.id } })
      .run();
  };
  const syncedFor = (hostId: string) => async (originalId: string, original: boolean, content: ProseMirrorNode[]) => {
    const key = `synced:${normId(originalId)}`;
    let entry = synced.get(key);
    if (!entry) synced.set(key, (entry = { id: links.get(key)?.pageId ?? randomUUID(), made: false }));
    if (original && !entry.made) {
      await placeSynced(key, entry, hostId, content);
      entry.made = true;
    } else if (!original && !entry.made && !entry.fallback) entry.fallback = { hostId, content };
    return entry.id;
  };

  const withContent = [...items.entries()].filter(([id, item]) => item.kind !== "database" && target.get(id)!.changed);
  step("content", withContent.length);
  for (const [id, item] of withContent) {
    const pageId = target.get(id)!.id;
    const blocks = await loadBlocks((item as Exclude<Item, { kind: "database" }>).page.id);
    const doc = await blocksToDoc(blocks, {
      pageFor: (notionId) => {
        const x = pageFor(notionId);
        // Full-page databases are linked; inline ones are shown in the page.
        const it = items.get(normId(notionId));
        return x && it ? { ...x, inline: it.kind === "database" && it.database.is_inline !== false } : x;
      },
      saveFile: (url, name) => saveFile(pageId, url, name),
      note: (what, detail) => note(what, at(id, { info: detail?.info }, detail?.blockId)),
      synced: syncedFor(pageId),
    });
    await writeContent(o.collab, db, pageId, doc);
    job.done++;
  }
  for (const [key, entry] of synced) if (!entry.made && entry.fallback) await placeSynced(key, entry, entry.fallback.hostId, entry.fallback.content);

  // --- 6. Remembered for the next import, as finished ----------------------------------------------
  for (const [id, item] of items) {
    db.insert(notionLinks)
      .values({ workspaceId: o.workspaceId, notionId: id, pageId: target.get(id)!.id, notionEditedAt: editedAt(item) })
      .onConflictDoUpdate({ target: [notionLinks.workspaceId, notionLinks.notionId], set: { pageId: target.get(id)!.id, notionEditedAt: editedAt(item) } })
      .run();
  }
}

/** Name of an image icon, for the report: its file's name, or the custom emoji's. */
function iconName(icon: NotionIcon): string {
  if (icon?.type === "custom_emoji") return icon.custom_emoji?.name || fileName(icon.custom_emoji?.url ?? "", "");
  const url = icon?.type === "file" ? icon.file?.url : icon?.type === "external" ? icon.external?.url : "";
  // Notion's own icons have relative addresses.
  return url ? fileName(url.startsWith("/") ? `https://www.notion.so${url}` : url, "") : "";
}

/** Title of a Notion page: its title property. */
export function pageTitle(page: NotionPage): string {
  const title = Object.values(page.properties ?? {}).find((p) => p.type === "title");
  return plainText(title?.title);
}

/** Column types that need nothing else than their own settings. */
function plainColumn(p: NotionPropertySchema, note: (what: string, info?: string) => void): { type: PropertyType; config: PropertyConfig } | null {
  switch (p.type) {
    case "title":
      return { type: "title", config: {} };
    case "rich_text":
      return { type: "text", config: {} };
    case "phone_number":
      return { type: "phone", config: {} };
    case "unique_id": {
      // Nootion's prefixes are letters, digits and _.
      const prefix = (p.unique_id?.prefix ?? "").replace(/[^\p{L}\p{N}_]/gu, "").slice(0, 20);
      return { type: "unique_id", config: prefix ? { prefix } : {} };
    }
    case "number": {
      const format = p.number?.format ?? "number";
      if (format === "percent") return { type: "percent", config: { decimals: 0 } };
      if (NUMBER_FORMATS[format]) return { type: "currency", config: { currency: NUMBER_FORMATS[format], decimals: 2 } };
      return { type: "number", config: {} };
    }
    case "select":
      return { type: "select", config: { options: toOptions(p.select?.options) } };
    case "status":
      return { type: "status", config: { options: toStatusOptions(p.status) } };
    case "multi_select":
      return { type: "multi_select", config: { options: toOptions(p.multi_select?.options) } };
    case "date":
      return { type: "date", config: {} };
    case "checkbox":
      return { type: "checkbox", config: {} };
    case "url":
      return { type: "url", config: {} };
    case "email":
      return { type: "email", config: {} };
    case "people":
      return { type: "person", config: {} };
    case "files":
      return { type: "file", config: {} };
    case "created_time":
      return { type: "created_time", config: {} };
    case "last_edited_time":
      return { type: "last_edited_time", config: {} };
    case "created_by":
      return { type: "created_by", config: {} };
    case "last_edited_by":
      return { type: "last_edited_by", config: {} };
    case "relation":
    case "rollup":
    case "formula":
      return null;
    default:
      note("propertyType", p.type);
      return null;
  }
}

interface CellContext {
  snapshot: PropertyType | undefined;
  relationIds: () => Promise<string[]>;
  rowFor: (notionId: string) => string | null;
  personId: (u: { id: string; person?: { email?: string } }) => string | null;
  saveFile: (url: string, name: string) => Promise<{ url: string; name: string } | null>;
  addOption: (o: SelectOption) => void;
  /** Notes what couldn't be imported as it was in this cell; info names the file, the people… */
  note: (what: string, info?: string) => void;
}

/** A Notion cell as a Nootion value (null when empty or computed by Nootion). */
async function cellValue(schema: NotionPropertySchema, v: NotionPropertyValue, prop: DatabaseProperty, c: CellContext): Promise<CellValue> {
  if (c.snapshot) {
    const f = v.formula;
    if (!f) return null;
    if (c.snapshot === "number") return typeof f.number === "number" ? f.number : null;
    if (c.snapshot === "checkbox") return f.boolean ?? null;
    if (c.snapshot === "date") return f.date ? { start: f.date.start, end: f.date.end } : null;
    return (f.string ?? (f.number ?? f.boolean ?? null) !== null) ? String(f.string ?? f.number ?? f.boolean) : null;
  }
  const option = (o: { id: string; name: string; color: string } | null | undefined) => {
    if (!o) return null;
    const known = prop.config.options?.find((x) => x.id === o.id || x.name === o.name.trim());
    if (known) return known.id;
    const [created] = toOptions([o]);
    if (!created) return null;
    c.addOption(created);
    return created.id;
  };
  switch (schema.type) {
    case "rich_text":
      return plainText(v.rich_text) || null;
    case "phone_number":
      return v.phone_number ?? null;
    case "unique_id":
      if (prop.type === "unique_id") return typeof v.unique_id?.number === "number" ? v.unique_id.number : null;
      return v.unique_id?.number === null || v.unique_id?.number === undefined
        ? null
        : `${v.unique_id.prefix ? `${v.unique_id.prefix}-` : ""}${v.unique_id.number}`;
    case "number":
      if (typeof v.number !== "number") return null;
      return prop.type === "percent" ? Math.round(v.number * 100 * 1e6) / 1e6 : v.number;
    case "select":
      return option(v.select);
    case "status":
      return option(v.status);
    case "multi_select":
      return (v.multi_select ?? []).map(option).filter((x): x is string => !!x);
    case "date":
      return v.date ? { start: v.date.start, end: v.date.end } : null;
    case "checkbox":
      return v.checkbox ?? null;
    case "url":
      return v.url ?? null;
    case "email":
      return v.email ?? null;
    case "people": {
      const people = v.people ?? [];
      const ids = people.map(c.personId).filter((x): x is string => !!x);
      const missing = people.filter((u) => !c.personId(u));
      if (missing.length) c.note("person", missing.map((u) => u.name || u.person?.email || u.id).join(", "));
      return ids;
    }
    case "files": {
      const out: { id: string; name: string }[] = [];
      for (const f of v.files ?? []) {
        const url = f.type === "file" ? f.file?.url : undefined;
        const saved = url ? await c.saveFile(url, f.name || fileName(url)) : null;
        if (saved) out.push({ id: saved.url.split("/").pop()!, name: saved.name });
        else c.note(f.type === "external" ? "externalFile" : "fileMissing", f.name || fileName(url ?? f.external?.url ?? "", ""));
      }
      return out;
    }
    case "relation": {
      const ids = await c.relationIds();
      const mapped = ids.map(c.rowFor).filter((x): x is string => !!x);
      if (mapped.length < ids.length) c.note("relationNotShared");
      return mapped;
    }
    default:
      return null;
  }
}
