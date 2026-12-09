import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { readMigrationFiles, type MigrationMeta } from "drizzle-orm/migrator";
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
};

type Migrator = { dialect: { migrate(m: MigrationMeta[], session: unknown, config: { migrationsFolder: string }): void }; session: unknown };

/** Drizzle's migrate(), except that renumbered upstream migrations a database already ran are only recorded. */
export function applyMigrations(db: BetterSQLite3Database<Record<string, unknown>> & { $client: Database.Database }, migrationsFolder: string): void {
  const tags: string[] = JSON.parse(fs.readFileSync(path.join(migrationsFolder, "meta/_journal.json"), "utf8")).entries.map((e: { tag: string }) => e.tag);
  const recorded = db.$client.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = '__drizzle_migrations'").get()
    ? new Set(db.$client.prepare<[], { hash: string }>("SELECT hash FROM __drizzle_migrations").all().map((row) => row.hash))
    : new Set<string>();
  const migrations = readMigrationFiles({ migrationsFolder }).map((migration, i) =>
    UPSTREAM_EQUIVALENTS[tags[i]]?.some((hash) => recorded.has(hash)) ? { ...migration, sql: [] } : migration,
  );
  const { dialect, session } = db as unknown as Migrator;
  dialect.migrate(migrations, session, { migrationsFolder });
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
