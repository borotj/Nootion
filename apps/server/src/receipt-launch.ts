import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { z } from "zod";
import { openDb } from "./db/index.js";
import { ADMISSION_MS } from "./bulk-lifecycle.js";

const recordSchema = z.object({
  contractVersion: z.literal(2),
  mode: z.enum(["normal", "hold"]),
  evidenceRef: z.string().regex(/^[A-Za-z0-9._:-]{1,128}$/),
  maintenanceAllowed: z.boolean(),
  retentionFloorMs: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
}).strict();
type LaunchRecord = z.infer<typeof recordSchema>;

// Resolve real existing ancestors as well as future data-directory components.
function canonical(p: string): string {
  const resolved = path.resolve(p);
  if (fs.existsSync(resolved)) return fs.realpathSync(resolved);
  const parent = path.dirname(resolved);
  if (parent === resolved) throw new Error("Cannot resolve launch path");
  return path.join(canonical(parent), path.basename(resolved));
}
function contains(parent: string, child: string) {
  const relative = path.relative(parent, child);
  return relative === "" || (!relative.startsWith(".." + path.sep) && relative !== ".." && !path.isAbsolute(relative));
}

/** The integrator provisions one external record/lock location per data directory.
 * No automatic stale-lock takeover: a crash requires verified stopped-process reconciliation.
 */
export function acquireReceiptLaunch(dataDir: string, statePath: string | undefined, requested: "normal" | "hold") {
  if (!statePath || !path.isAbsolute(statePath)) throw new Error("External receipt launch record is required");
  const canonicalData = canonical(dataDir);
  const absolute = path.resolve(statePath);
  const resolved = path.join(fs.realpathSync(path.dirname(absolute)), path.basename(absolute));
  if (contains(canonicalData, resolved) || contains(canonicalData, resolved + ".lock")) throw new Error("Receipt launch state must be outside restored data");
  const lock = resolved + ".lock";
  fs.mkdirSync(lock, { mode: 0o700 });
  let record: LaunchRecord;
  try {
    const stat = fs.lstatSync(resolved);
    if (!stat.isFile() || stat.size > 4096) throw new Error("Invalid receipt launch record");
    record = recordSchema.parse(JSON.parse(fs.readFileSync(resolved, "utf8")));
    if (record.mode !== requested || (record.mode === "hold" && record.maintenanceAllowed)) throw new Error("Receipt recovery hold or launch mode mismatch");
  } catch (error) {
    fs.rmdirSync(lock);
    throw error;
  }
  let released = false;
  return { record, release() {
    if (!released) {
      fs.rmdirSync(lock);
      released = true;
    }
  } };
}

/** Fixed read-only offline diagnostics; no application construction or arbitrary SQL input. */
export function inspectReceiptRecovery(filename: string) {
  const sqlite = new Database(filename, { readonly: true, fileMustExist: true });
  try {
    const integrity = sqlite.pragma("integrity_check", { simple: true });
    if (integrity !== "ok") throw new Error("SQLite recovery integrity check failed");
    const has = (name: string) => !!sqlite.prepare("select name from sqlite_master where type='table' and name=?").get(name);
    const receipts = has("bulk_row_receipts");
    const lifecycle = has("bulk_receipt_state");
    const phases = receipts ? sqlite.prepare("select phase, count(*) as count from bulk_row_receipts group by phase order by phase").all() : [];
    const state = lifecycle ? sqlite.prepare("select watermark, policy_version, retention_days from bulk_receipt_state where id=1").get() : null;
    return { integrity, receipts, lifecycle, phases, state };
  } finally { sqlite.close(); }
}

/** Explicit offline metadata migration/extension. Never delete or dispatch a receipt. */
export function prepareReceiptRecovery(filename: string, retentionDays: number, retentionFloorMs = 0) {
  if (!Number.isInteger(retentionDays) || retentionDays < 1 || retentionDays > 3650 || !Number.isSafeInteger(retentionFloorMs) || retentionFloorMs < 0) throw new Error("Invalid recovery retention");
  if (!fs.statSync(filename).isFile()) throw new Error("Recovery database is missing");
  inspectReceiptRecovery(filename);
  const db = openDb(filename);
  try {
    const sqlite = db.$client;
    return sqlite.transaction(() => {
      const row = sqlite.prepare("select watermark, policy_version from bulk_receipt_state where id=1").get() as { watermark: number; policy_version: number } | undefined;
      if (!row || !Number.isSafeInteger(row.watermark) || row.watermark < 0 || !Number.isSafeInteger(row.policy_version) || row.policy_version < 0) throw new Error("Invalid restored receipt clock");
      const floor = row.watermark + Math.max(retentionDays * ADMISSION_MS, retentionFloorMs);
      if (!Number.isSafeInteger(floor)) throw new Error("Recovery deadline overflow");
      if (row.policy_version === 0) {
        // Preserve the approved floor in the receipts themselves before release. Resolution and
        // policy provenance are still initialized at the first normal V2 boot.
        const invalid = sqlite.prepare("select count(*) as n from bulk_row_receipts where phase in ('committed','conflict') and (identity_version!=1 or resolved_at is not null or policy_version is not null or (deadline is not null and (typeof(deadline)!='integer' or deadline<0 or deadline>9007199254740991)))").get() as { n: number };
        if (invalid.n || row.watermark !== 0) throw new Error("Invalid legacy receipt retention");
        const changed = sqlite.prepare("update bulk_row_receipts set deadline=? where identity_version=1 and phase in ('committed','conflict') and (deadline is null or deadline<?)").run(floor, floor).changes;
        return { extended: changed, legacyInitializationPending: true };
      }
      const invalid = sqlite.prepare("select count(*) as n from bulk_row_receipts where phase in ('committed','conflict','closed_unknown') and (typeof(deadline)!='integer' or deadline<0 or deadline>9007199254740991)").get() as { n: number };
      if (invalid.n) throw new Error("Invalid restored receipt deadlines");
      const changed = sqlite.prepare("update bulk_row_receipts set deadline=? where phase in ('committed','conflict','closed_unknown') and deadline<?").run(floor, floor).changes;
      return { extended: changed, legacyInitializationPending: false };
    }).immediate();
  } finally { db.$client.close(); }
}
