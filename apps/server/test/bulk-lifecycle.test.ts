import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { BulkLifecycle, ADMISSION_MS } from "../src/bulk-lifecycle.js";
import { openDb } from "../src/db/index.js";
import { findReceipt, reserveReceipt, completeReceipt } from "../src/bulk-row-receipts.js";
import { acquireReceiptLaunch } from "../src/receipt-launch.js";
import { makeApp, setupAdmin } from "./helpers.js";

const scope = { userId: "synthetic-principal", databaseId: "synthetic-database" };
const create = { kind: "create" } as const;

it("credits an immutable boot anchor once, conserves crash loss and latches clock failure", () => {
  const db = openDb(":memory:");
  try {
    let now = 0;
    const life = new BulkLifecycle(db, 90, false, () => now);
    const watermark = () => (db.$client.prepare("select watermark from bulk_receipt_state where id=1").get() as { watermark: number }).watermark;
    now = 100; life.checkpoint();
    expect(watermark()).toBe(100);
    now = 160; life.checkpoint(); life.checkpoint();
    expect(watermark()).toBe(160);
    now = 190;
    const operationId = life.issue(scope, [create]).operationIds[0]!;
    // Issuance checkpoints; use a rolled back reservation at a later sample.
    now = 210;
    expect(() => db.transaction(tx => { life.admit(tx, { ...scope, operationId }, create); throw new Error("synthetic rollback"); })).toThrow("synthetic rollback");
    expect(watermark()).toBe(190);
    life.close();
    now = 1000;
    const next = new BulkLifecycle(db, 91, false, () => now);
    now = 1020; next.checkpoint();
    expect(watermark()).toBe(210);
    now = 1019;
    expect(next.contract().admissionMode).toBe("closed");
    now = 2000;
    expect(next.contract().admissionMode).toBe("closed");
    expect(() => next.issue(scope, [create])).toThrow();
  } finally { db.$client.close(); }
});

it("retains unresolved receipts, retires old identities, closes only prior-boot pending and compacts atomically", async () => {
  const app = await makeApp();
  const db = app.db;
  try {
    const actor = await setupAdmin(app);
    const actorId = await actor.id();
    await app.close();
    app.bulkLifecycle!.close();
    let now = 0;
    let life = new BulkLifecycle(db, 1, true, () => now);
    const [finished, pending, unused] = life.issue(scope, [create, create, create]).operationIds;
    const reservation = (operationId: string) => ({ ...scope, operationId, kind: "create" as const, rowId: randomUUID(), digest: "synthetic" });
    const first = reservation(finished!);
    const uncertain = reservation(pending!);
    expect(() => reserveReceipt(db, { ...first, databaseId: "other" }, life)).toThrow();
    expect(reserveReceipt(db, first, life).fresh).toBe(true);
    expect(reserveReceipt(db, first, life).fresh).toBe(false);
    expect(reserveReceipt(db, uncertain, life).fresh).toBe(true);
    db.transaction(tx => completeReceipt(tx, first, "a".repeat(64), life));
    expect(() => life.closeUnknown(actorId, uncertain, "synthetic", "outcome_unverifiable")).toThrow();
    now = ADMISSION_MS - 1;
    expect(life.compact(actorId).removed).toBe(0);
    now = ADMISSION_MS;
    // Rotation and deadline equality are both required. Old unused ID cannot reserve.
    expect(() => reserveReceipt(db, reservation(unused!), life)).toThrow();
    db.$client.exec("CREATE TRIGGER fail_receipt_audit BEFORE INSERT ON audit_events WHEN NEW.target_id='bulk-receipts' BEGIN SELECT RAISE(ABORT,'synthetic audit failure'); END");
    expect(() => life.compact(actorId)).toThrow();
    expect(findReceipt(db, first)?.phase).toBe("committed");
    db.$client.exec("DROP TRIGGER fail_receipt_audit");
    expect(life.compact(actorId).removed).toBe(1);
    expect(findReceipt(db, first)).toBeUndefined();
    expect(() => reserveReceipt(db, first, life)).toThrow();
    expect(findReceipt(db, uncertain)?.phase).toBe("reserved");
    life.close();
    life = new BulkLifecycle(db, 2, true, () => now);
    expect(life.closeUnknown(actorId, uncertain, "synthetic", "outcome_unverifiable")).toMatchObject({ status: "indeterminate", retryable: false });
    const closed = findReceipt(db, uncertain)!;
    expect(closed.phase).toBe("closed_unknown");
    expect(closed.deadline! - closed.resolvedAt!).toBe(2 * ADMISSION_MS);
    expect(() => life.closeUnknown(actorId, uncertain, "synthetic", "outcome_unverifiable")).toThrow();
    expect(findReceipt(db, uncertain)?.deadline).toBe(closed.deadline);
    now += 2 * ADMISSION_MS;
    expect(life.compact(actorId).removed).toBe(1);
    expect(() => reserveReceipt(db, uncertain, life)).toThrow();
  } finally { if (db.$client.open) db.$client.close(); }
});

it("refuses missing, internal, held and overlapping launch state without touching the database", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nootion-receipt-launch-"));
  const data = path.join(dir, "data");
  const state = path.join(dir, "launch.json");
  const write = (mode: "normal" | "hold") => fs.writeFileSync(state, JSON.stringify({ contractVersion: 2, mode, evidenceRef: "synthetic", maintenanceAllowed: false }));
  try {
    expect(() => acquireReceiptLaunch(data, undefined, "normal")).toThrow();
    expect(() => acquireReceiptLaunch(data, state, "normal")).toThrow();
    fs.mkdirSync(data);
    expect(() => acquireReceiptLaunch(data, path.join(data, "state.json"), "normal")).toThrow();
    write("hold");
    expect(() => acquireReceiptLaunch(data, state, "normal")).toThrow();
    const hold = acquireReceiptLaunch(data, state, "hold");
    expect(() => acquireReceiptLaunch(data, state, "hold")).toThrow();
    hold.release();
    fs.writeFileSync(state, "{}");
    expect(() => acquireReceiptLaunch(data, state, "normal")).toThrow();
    write("normal");
    const launch = acquireReceiptLaunch(data, state, "normal");
    expect(() => acquireReceiptLaunch(data, state, "normal")).toThrow();
    launch.release();
    expect(fs.readdirSync(data)).toEqual([]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// Optional receipt configuration must never prevent native service startup.
it("keeps normal application routes available when bulk receipt initialization fails", async () => {
  const app = await makeApp(undefined, { BULK_RECEIPT_RETENTION_DAYS: "0" });
  try {
    expect((await app.inject("/api/health")).statusCode).toBe(200);
    const admin = await setupAdmin(app);
    expect(await admin.createPage(await admin.personalWorkspace(), "Synthetic normal page")).toBeTruthy();
    const discovery = await admin.get("/api/databases?includeBulkContract=true");
    expect(discovery.statusCode).toBe(200);
    expect(discovery.json().bulkContract.admissionMode).toBe("closed");
  } finally { await app.close(); app.db.$client.close(); }
});
