import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { readMigrationFiles } from "drizzle-orm/migrator";
import type { BaseSQLiteDatabase } from "drizzle-orm/sqlite-core";
import * as schema from "./schema.js";

export type Db = BetterSQLite3Database<typeof schema> & { $client: Database.Database };
/** A database or an open transaction. */
export type DbLike = BaseSQLiteDatabase<"sync", Database.RunResult, typeof schema>;

function findMigrationsDir(): string {
  if (process.env.MIGRATIONS_DIR) return path.resolve(process.env.MIGRATIONS_DIR);
  // Works from src/db (dev, tests) and from dist (bundled build).
  const here = path.dirname(fileURLToPath(import.meta.url));
  for (const candidate of [path.join(here, "../../migrations"), path.join(here, "../migrations")]) {
    if (fs.existsSync(path.join(candidate, "meta/_journal.json"))) return candidate;
  }
  throw new Error("Migrations folder not found.");
}

/**
 * Upstream migrations that this fork applies under another number, by fork tag: the hashes of the
 * upstream files. A database that ran them on the upstream image records them without running
 * them again. Add an entry whenever an upstream sync renumbers a migration.
 */
export const UPSTREAM_EQUIVALENTS: Record<string, string[]> = {
  // Upstream v4.4.0 0051_cover_search.
  "0058_cover_search": ["a77c8308f559aeb901b0aec076e1178eea0b09090e93e88ae6edbb9b26880a6c"],
  // Upstream v5.0.0 0052_page_font.
  "0063_page_font": ["aad892389c7b7e275ace10953c2dc73b8c0b8b208eef374879e8c60bfc25c655"],
  // Upstream v5.0.0 0053_custom_themes.
  "0064_custom_themes": ["e3c1902493e02611268b72ea441c6ba301938923058590b201c6d3cf971465dc"],
  // Upstream v5.0.0 0054_daily_notes.
  "0065_daily_notes": ["4818cf2b35514700db12159a560c4f0901d6c9dae40ae2b421912bf84d820d61"],
  // Upstream v5.0.0 0055_server_templates.
  "0066_server_templates": ["0c97bc2e73358fd2fb4fb761679be7854e6544945be05a1d157a7919962b41a7"],
  // Upstream v5.0.0 0056_local_graph.
  "0067_local_graph": ["f30c56d848fa80038f5f7bacd3267b76c9145dc809a248b46e5d8d8b4a50706b"],
  // Upstream v5.0.0 0057_public_sites.
  "0068_public_sites": ["f531bd599ba4c82a48e1e4b295c10422efbe0ca9e5648ed9e22fffdd0f56fbad"],
  // Upstream v5.0.0 0058_block_restore.
  "0069_block_restore": ["ce58396be62bda9b59d29a85ac1461fe0ae77ead5b97b0bd3786325c235e93f5"],
  // Upstream v5.0.0 0059_database_forms.
  "0070_database_forms": ["ae8de50b741a3034565d8f401b7c0279e366489c0ee538a83ef6574015b755a8"],
  // Upstream v5.0.0 0060_pdf_annotations.
  "0071_pdf_annotations": ["42c45faac0fed6b3c8dff6a8f40a712e2ad81395d27ca638f78e05a9e724a9ac"],
  // Upstream v6.0.0 0061_page_properties.
  "0072_page_properties": ["b61970a0c0fffbb448e31a8b83b9cbe0156c994393a5f03a1fd60c7920672fd3"],
  // Upstream v6.0.0 0062_name_new_pages.
  "0073_name_new_pages": ["51efbc97dc0f71095f456dfdcae852eef0433d083fdc19e6e807b0ade0330865"],
  // Upstream v6.1.0 0063_unused_attachments.
  "0074_unused_attachments": ["114ac650d2a7bff2d44290169818b8d054d6d2de435f4e97619bada4c9bcdbc6"],
  // Upstream v6.3.0 0064_search_nested_blocks.
  "0077_search_nested_blocks": ["cc679b3d666e64c2e5bb439c33c766e56bf2434cfbfbe5c4805e87e5659f4de7"],
  // Upstream v6.3.0 0065_public_form_config_hash: the same statement as the fork's own 0075.
  "0075_button_link_approval": ["7140da63509980904e07fc44c9e0d2ed4132b9540add8e78f19e1c82ad7f499d"],
  // Upstream v6.4.0 0066_full_width_pages.
  "0078_full_width_pages": ["88bbd1d68c1c7f83d5da0f6e727a28b038f3d2f3857558cbf12584260a34f746"],
  // Upstream v6.5.0 0067_comment_agents.
  "0079_comment_agents": ["e45108b6c98a8f8a80ff0096cf4c7671bd56b6f89b5e0d993d69d8db9f580ded"],
  // Upstream v6.5.0 0068_user_shortcuts.
  "0080_user_shortcuts": ["b6d9deb02835eba225c3d09e9fb397b2d633bc61fa259a06a4882e6c524ed4e8"],
  // Upstream v6.5.0 0069_default_currency.
  "0081_default_currency": ["795e1359e1b1f2ad585d10b1b1a83c7f56429d2eb47eaa3bf22cf4ac8dc788cb"],
  // Upstream v6.5.0 0070_view_data_sources.
  "0082_view_data_sources": ["5b3e2efe94dabdc4015c561fa387a31234b15025165157f261dadf1ddcd27cf3"],
};

/**
 * Drizzle's migrate(), except that it decides what is pending from the migrations a database recorded, not from the
 * newest one: a migration runs unless its `when` or its hash is already recorded. Drizzle skips every migration older
 * than the newest recorded one, which would silently leave out the fork's own migrations on a database created by a
 * newer upstream image. Renumbered upstream migrations a database already ran are only recorded.
 */
export function applyMigrations(db: BetterSQLite3Database<Record<string, unknown>> & { $client: Database.Database }, migrationsFolder: string): void {
  const client = db.$client;
  const tags: string[] = JSON.parse(fs.readFileSync(path.join(migrationsFolder, "meta/_journal.json"), "utf8")).entries.map((e: { tag: string }) => e.tag);
  client.exec('CREATE TABLE IF NOT EXISTS "__drizzle_migrations" (id SERIAL PRIMARY KEY, hash text NOT NULL, created_at numeric)');
  const rows = client.prepare<[], { hash: string; created_at: string | number }>('SELECT hash, created_at FROM "__drizzle_migrations"').all();
  const hashes = new Set(rows.map((row) => row.hash));
  const whens = new Set(rows.map((row) => Number(row.created_at)));
  const insert = client.prepare('INSERT INTO "__drizzle_migrations" ("hash", "created_at") VALUES (?, ?)');
  client.transaction(() => {
    readMigrationFiles({ migrationsFolder }).forEach((migration, i) => {
      if (hashes.has(migration.hash) || whens.has(migration.folderMillis)) return;
      const ranUpstream = UPSTREAM_EQUIVALENTS[tags[i]]?.some((hash) => hashes.has(hash));
      if (!ranUpstream) for (const statement of migration.sql) client.exec(statement);
      insert.run(migration.hash, migration.folderMillis);
    });
  })();
}

/** Opens (or creates) the SQLite database and applies pending migrations. Use ":memory:" in tests. */
export function openDb(file: string): Db {
  if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });
  const sqlite = new Database(file);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("foreign_keys = ON");
  sqlite.pragma("busy_timeout = 5000");
  const db = drizzle(sqlite, { schema }) as Db;
  applyMigrations(db, findMigrationsDir());
  return db;
}

export { schema };
