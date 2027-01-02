import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { afterEach, expect, it } from "vitest";
import { applyMigrations, UPSTREAM_EQUIVALENTS } from "../src/db/index.js";

const migrations = fileURLToPath(new URL("../migrations/", import.meta.url));
const journal = JSON.parse(fs.readFileSync(path.join(migrations, "meta/_journal.json"), "utf8"));
type Entry = { idx: number; when: number; tag: string };
const entries: Entry[] = journal.entries;
// Upstream v4.4.0 numbered the cover search migration 0051; its file ends with a newline.
const UPSTREAM_COVER = { tag: "0051_cover_search", when: 1796025359371, fork: "0058_cover_search" };

const dirs: string[] = [];
const dbs: Database.Database[] = [];
afterEach(() => {
  dbs.splice(0).forEach((db) => db.close());
  dirs.splice(0).forEach((dir) => fs.rmSync(dir, { recursive: true, force: true }));
});

/** A migrations folder holding the shared migrations up to `lastShared`, then `extra` upstream-only entries. */
function upstreamFolder(lastShared: string, extra: { entry: Entry; sql: string }[] = []): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "upstream-migrations-"));
  dirs.push(dir);
  fs.cpSync(migrations, dir, { recursive: true });
  const shared = entries.slice(0, entries.findIndex((e) => e.tag === lastShared) + 1);
  for (const { entry, sql } of extra) fs.writeFileSync(path.join(dir, `${entry.tag}.sql`), sql);
  fs.writeFileSync(path.join(dir, "meta/_journal.json"), JSON.stringify({ ...journal, entries: [...shared, ...extra.map((e) => e.entry)] }));
  return dir;
}

function open(): ReturnType<typeof drizzle> & { $client: Database.Database } {
  const sqlite = new Database(":memory:");
  dbs.push(sqlite);
  sqlite.pragma("foreign_keys = ON");
  return drizzle(sqlite);
}

const upstreamCoverSql = () => fs.readFileSync(path.join(migrations, `${UPSTREAM_COVER.fork}.sql`), "utf8") + "\n";
const tables = (db: Database.Database) =>
  db.prepare<[], { name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all().map((t) => t.name);
const recorded = (db: Database.Database) =>
  db.prepare<[], { hash: string; created_at: number }>("SELECT hash, created_at FROM __drizzle_migrations ORDER BY created_at").all();

it("records the upstream hash of every renumbered migration it names", () => {
  expect(Object.keys(UPSTREAM_EQUIVALENTS).every((tag) => entries.some((e) => e.tag === tag))).toBe(true);
  expect(crypto.createHash("sha256").update(upstreamCoverSql()).digest("hex")).toBe(UPSTREAM_EQUIVALENTS[UPSTREAM_COVER.fork][0]);
});

it("upgrades a database from upstream v4.4.0 and keeps its data", () => {
  const upstream = upstreamFolder("0050_database_description", [
    { entry: { idx: 49, when: UPSTREAM_COVER.when, tag: UPSTREAM_COVER.tag }, sql: upstreamCoverSql() },
  ]);
  const db = open();
  migrate(db, { migrationsFolder: upstream });
  db.$client.exec(`
    INSERT INTO workspaces (id, name, kind) VALUES ('w', 'Synthetic', 'shared');
    INSERT INTO pages (id, workspace_id, cover_credit) VALUES ('p', 'w', '{"name":"Example"}');
    INSERT INTO cover_search_settings (id, config, updated_at) VALUES ('default', '{}', 0);
  `);
  // Plain Drizzle runs the fork's copy of the cover migration again and fails.
  expect(() => migrate(db, { migrationsFolder: migrations })).toThrow(/cover_search_settings/);

  applyMigrations(db, migrations);

  const fresh = open();
  applyMigrations(fresh, migrations);
  expect(tables(db.$client)).toEqual(tables(fresh.$client));
  expect(db.$client.prepare("SELECT cover_credit FROM pages WHERE id = 'p'").get()).toEqual({ cover_credit: '{"name":"Example"}' });
  expect(db.$client.prepare("SELECT count(*) AS n FROM cover_search_settings").get()).toEqual({ n: 1 });
  expect(recorded(db.$client).map((r) => Number(r.created_at))).toEqual([...entries.slice(0, 49).map((e) => e.when), UPSTREAM_COVER.when, ...entries.slice(49).map((e) => e.when)]);
  expect(db.$client.pragma("foreign_key_check")).toEqual([]);
});

it("upgrades a database from upstream before v4.4.0", () => {
  const db = open();
  migrate(db, { migrationsFolder: upstreamFolder("0050_database_description") });
  applyMigrations(db, migrations);
  const fresh = open();
  applyMigrations(fresh, migrations);
  expect(recorded(db.$client)).toEqual(recorded(fresh.$client));
  expect(tables(db.$client)).toEqual(tables(fresh.$client));
});

it("leaves a database already on this fork unchanged", () => {
  const db = open();
  migrate(db, { migrationsFolder: migrations });
  const before = recorded(db.$client);
  applyMigrations(db, migrations);
  expect(recorded(db.$client)).toEqual(before);
});

it("still runs the fork's cover migration on a fork database from before it", () => {
  const db = open();
  migrate(db, { migrationsFolder: upstreamFolder("0057_cascade_indexes") });
  applyMigrations(db, migrations);
  expect(tables(db.$client)).toContain("cover_search_settings");
  expect(db.$client.prepare("SELECT cover_credit FROM pages").all()).toEqual([]);
});

it("records the upstream hash of every renumbered v5.0.0 migration, byte for byte", () => {
  for (const tag of Object.keys(UPSTREAM_EQUIVALENTS).filter((t) => Number(t.slice(0, 4)) >= 63)) {
    const sql = fs.readFileSync(path.join(migrations, `${tag}.sql`));
    expect(crypto.createHash("sha256").update(sql).digest("hex")).toBe(UPSTREAM_EQUIVALENTS[tag][0]);
  }
});

it("runs the fork's own migrations on a database whose newest migration comes from a newer upstream", () => {
  const newest = Math.max(...entries.map((e) => e.when));
  const sql = "CREATE TABLE future_upstream (id text PRIMARY KEY);";
  // An upstream database: the shared migrations, then a migration dated after every one of the fork's.
  const upstream = upstreamFolder("0050_database_description", [{ entry: { idx: 49, when: newest + 1000, tag: "0051_future_upstream" }, sql }]);
  // This fork's migrations, renumbered after that upstream migration the way a sync does.
  const target = fs.mkdtempSync(path.join(os.tmpdir(), "future-migrations-"));
  dirs.push(target);
  fs.cpSync(migrations, target, { recursive: true });
  fs.writeFileSync(path.join(target, "0099_future_upstream.sql"), sql);
  const journalPath = path.join(target, "meta/_journal.json");
  const merged = JSON.parse(fs.readFileSync(journalPath, "utf8"));
  merged.entries.push({ idx: merged.entries.length, version: "6", when: newest + 1000, tag: "0099_future_upstream", breakpoints: true });
  fs.writeFileSync(journalPath, JSON.stringify(merged));

  const plain = open();
  migrate(plain, { migrationsFolder: upstream });
  migrate(plain, { migrationsFolder: target });
  // Plain Drizzle leaves every fork migration out, without a word.
  expect(tables(plain.$client)).not.toContain("bulk_row_receipts");

  const db = open();
  migrate(db, { migrationsFolder: upstream });
  applyMigrations(db, target);
  expect(tables(db.$client)).toContain("bulk_row_receipts");
  expect(tables(db.$client)).toContain("future_upstream");
  expect(db.$client.prepare("SELECT count(*) AS n FROM __drizzle_migrations").get()).toEqual({ n: merged.entries.length });
  // Running it again changes nothing.
  const before = recorded(db.$client);
  applyMigrations(db, target);
  expect(recorded(db.$client)).toEqual(before);
});

it("upgrades a database created by upstream v6.0.0: page properties arrive, the fork's own migrations run, data stays", () => {
  // Upstream's own migrations: the shared ones up to 0050, the cover search, and every renumbered upstream migration.
  const upstreamTags = new Set(entries.filter((e) => Number(e.tag.slice(0, 4)) <= 50 || e.tag in UPSTREAM_EQUIVALENTS).map((e) => e.tag));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "upstream-v6-migrations-"));
  dirs.push(dir);
  fs.cpSync(migrations, dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "meta/_journal.json"), JSON.stringify({ ...journal, entries: entries.filter((e) => upstreamTags.has(e.tag)) }));

  const db = open();
  migrate(db, { migrationsFolder: dir });
  const columns = (table: string) => db.$client.prepare<[], { name: string }>(`SELECT name FROM pragma_table_info('${table}')`).all().map((c) => c.name);
  expect(columns("pages")).toContain("properties_display");
  expect(columns("users")).toContain("name_new_pages");
  expect(tables(db.$client)).not.toContain("bulk_row_receipts");
  db.$client.prepare("INSERT INTO users (id, email, name, password_hash, created_at) VALUES ('u1', 'a@example.org', 'A', 'x', 0)").run();

  applyMigrations(db, migrations);
  expect(tables(db.$client)).toContain("bulk_row_receipts");
  expect(tables(db.$client)).toContain("database_unique_constraints");
  expect(db.$client.prepare("SELECT name_new_pages, page_properties FROM users WHERE id = 'u1'").get()).toEqual({ name_new_pages: 1, page_properties: "shown" });
  // Nothing ran twice: every migration of the fork is recorded once.
  expect(db.$client.prepare("SELECT count(*) AS n FROM __drizzle_migrations").get()).toEqual({ n: entries.length });
});

it("runs the two v6.0.0 migrations once on a fork database from before them", () => {
  const folder = upstreamFolder("0071_pdf_annotations");
  const db = open();
  migrate(db, { migrationsFolder: folder });
  expect(db.$client.prepare<[], { name: string }>("SELECT name FROM pragma_table_info('pages')").all().map((c) => c.name)).not.toContain("properties_display");
  applyMigrations(db, migrations);
  expect(db.$client.prepare<[], { name: string }>("SELECT name FROM pragma_table_info('pages')").all().map((c) => c.name)).toContain("properties_display");
  const before = recorded(db.$client);
  applyMigrations(db, migrations);
  expect(recorded(db.$client)).toEqual(before);
});

/** What v6.5.0 added, with upstream's names and dates. */
const V65 = [
  { tag: "0067_comment_agents", when: 1798570361720, fork: "0079_comment_agents" },
  { tag: "0068_user_shortcuts", when: 1798799877653, fork: "0080_user_shortcuts" },
  { tag: "0069_default_currency", when: 1798800570709, fork: "0081_default_currency" },
  { tag: "0070_view_data_sources", when: 1798802718832, fork: "0082_view_data_sources" },
];

it("upgrades a database created by upstream v6.5.0 without running its migrations again", () => {
  const upstream = [
    { tag: "0064_search_nested_blocks", when: 1798112767607, fork: "0077_search_nested_blocks" },
    { tag: "0065_public_form_config_hash", when: 1798112767608, fork: "0075_button_link_approval" },
    { tag: "0066_full_width_pages", when: 1798406793315, fork: "0078_full_width_pages" },
    ...V65,
  ];
  const forks = new Set(upstream.map((m) => m.fork));
  const older = entries.filter((e) => (Number(e.tag.slice(0, 4)) <= 50 || e.tag in UPSTREAM_EQUIVALENTS) && !forks.has(e.tag));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "upstream-v65-migrations-"));
  dirs.push(dir);
  fs.cpSync(migrations, dir, { recursive: true });
  for (const m of upstream) fs.copyFileSync(path.join(migrations, `${m.fork}.sql`), path.join(dir, `${m.tag}.sql`));
  const added = upstream.map((m, i) => ({ idx: 100 + i, version: "6", when: m.when, tag: m.tag, breakpoints: true }));
  fs.writeFileSync(path.join(dir, "meta/_journal.json"), JSON.stringify({ ...journal, entries: [...older, ...added] }));

  const db = open();
  migrate(db, { migrationsFolder: dir });
  applyMigrations(db, migrations);
  const fresh = open();
  applyMigrations(fresh, migrations);
  expect(tables(db.$client)).toEqual(tables(fresh.$client));
  expect(db.$client.prepare("SELECT count(*) AS n FROM __drizzle_migrations").get()).toEqual({ n: entries.length });
});

it("upgrades a database created by upstream v6.4.0 without running its three migrations again", () => {
  // Upstream's names and dates for what this fork renumbered, or already had (the public form fingerprint).
  const v64 = [
    { tag: "0064_search_nested_blocks", when: 1798112767607, fork: "0077_search_nested_blocks" },
    { tag: "0065_public_form_config_hash", when: 1798112767608, fork: "0075_button_link_approval" },
    { tag: "0066_full_width_pages", when: 1798406793315, fork: "0078_full_width_pages" },
  ];
  // Neither what v6.4.0 added, nor what came after it.
  const forks = new Set([...v64.map((m) => m.fork), ...V65.map((m) => m.fork)]);
  const older = entries.filter((e) => (Number(e.tag.slice(0, 4)) <= 50 || e.tag in UPSTREAM_EQUIVALENTS) && !forks.has(e.tag));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "upstream-v64-migrations-"));
  dirs.push(dir);
  fs.cpSync(migrations, dir, { recursive: true });
  for (const m of v64) fs.copyFileSync(path.join(migrations, `${m.fork}.sql`), path.join(dir, `${m.tag}.sql`));
  const added = v64.map((m, i) => ({ idx: 100 + i, version: "6", when: m.when, tag: m.tag, breakpoints: true }));
  fs.writeFileSync(path.join(dir, "meta/_journal.json"), JSON.stringify({ ...journal, entries: [...older, ...added] }));

  const db = open();
  migrate(db, { migrationsFolder: dir });
  db.$client.prepare("INSERT INTO users (id, email, name, password_hash, created_at, full_width_pages) VALUES ('u1', 'a@example.org', 'A', 'x', 0, 1)").run();

  applyMigrations(db, migrations);
  const fresh = open();
  applyMigrations(fresh, migrations);
  expect(tables(db.$client)).toEqual(tables(fresh.$client));
  expect(db.$client.prepare("SELECT full_width_pages FROM users WHERE id = 'u1'").get()).toEqual({ full_width_pages: 1 });
  expect(db.$client.prepare("SELECT count(*) AS n FROM __drizzle_migrations").get()).toEqual({ n: entries.length });
});
