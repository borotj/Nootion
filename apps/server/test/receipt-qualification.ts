// Explicit opt-in; never discovered by the default Vitest suite. All data is disposable.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import Database from "better-sqlite3";
import { BulkLifecycle, ADMISSION_MS } from "../src/bulk-lifecycle.js";
import { reserveReceipt, findReceipt, completeReceipt } from "../src/bulk-row-receipts.js";
import { openDb } from "../src/db/index.js";
import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { acquireReceiptLaunch } from "../src/receipt-launch.js";
import { setupAdmin } from "./helpers.js";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "nootion-receipt-qualification-"));
const target = { kind: "create" } as const;
const env = { ...process.env, APP_SECRET: "synthetic-qualification-secret", APP_URL: "http://127.0.0.1:3000", HOST: "127.0.0.1", PORT: "0", UPDATE_CHECK: "false", DEMO_PAGE: "false", BULK_RECEIPT_MAINTENANCE: "false", BULK_RECEIPT_RETENTION_DAYS: "90" };
const median = (a: number[]) => [...a].sort((a,b) => a-b)[Math.floor(a.length / 2)]!;
const time = (fn: () => void) => { const before = performance.now(); fn(); return performance.now() - before; };
const capacity = async (n: number) => {
  const dir = path.join(root, "capacity-" + n);
  fs.mkdirSync(dir);
  const filename = path.join(dir, "nootion.db");
  const db = openDb(filename);
  const app = await buildApp({ db, config: loadConfig({ ...env, DATA_DIR: dir }) });
  try {
    const admin = await setupAdmin(app);
    const actor = await admin.id();
    await app.close();
    app.bulkLifecycle!.close();
    let now = 0;
    const life = new BulkLifecycle(db, 1, true, () => now);
    const scope = { userId: "synthetic-000", databaseId: "synthetic-db" };
    const issue = () => life.issue(scope, [target]).operationIds[0]!;
    const generation = issue().split(".")[1]!;
    const state = db.$client.prepare("select watermark,policy_version from bulk_receipt_state where id=1").get() as { watermark: number; policy_version: number };
    // Seed old synthetic historical receipts with canonical-length IDs and real indexed schema, not business writes.
    const insert = db.$client.prepare("insert into bulk_row_receipts (user_id,database_id,operation_id,kind,row_id,digest,phase,historical_revision,identity_version,generation,boot_id,resolved_at,deadline,policy_version) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?)");
    const seedMs = time(() => db.$client.transaction(() => {
      for (let i=0;i<n;i++) {
        const pending = i % 20 === 0;
        const userId = "synthetic-" + String(Math.floor(i/10000)).padStart(3,"0");
        const id = ["v2",generation,i.toString(16).padStart(32,"0"),"0".repeat(64)].join(".");
        insert.run(userId,scope.databaseId,id,"create",randomUUID(),"a".repeat(64),pending?"reserved":"committed",pending?null:"b".repeat(64),2,generation,life.bootId,pending?null:state.watermark,pending?null:state.watermark+ADMISSION_MS,pending?null:state.policy_version);
      }
    })());
    const key = { ...scope, operationId: issue(), kind:"create" as const, rowId: randomUUID(), digest:"synthetic" };
    assert.throws(() => reserveReceipt(db,key,life), { code:"receipt_capacity" });
    if (n===100000) {
      const other = { userId:"synthetic-other", databaseId:scope.databaseId };
      const operationId = life.issue(other,[target]).operationIds[0]!;
      assert.throws(() => reserveReceipt(db,{...other,operationId,kind:"create",rowId:randomUUID(),digest:"synthetic"},life),{code:"receipt_capacity"});
    }
    const before = life.preview();
    assert.equal(before.total,n);
    assert.equal(before.reserved,n/20);
    const retiredKey = key.operationId;
    now = ADMISSION_MS;
    life.checkpoint();
    assert.throws(() => reserveReceipt(db,key,life),{code:"operation_identity_retired"});
    const previewMs = Array.from({length:10},()=>time(()=>{assert.equal(life.preview().reclaimable,n-n/20);life.preview(scope);}));
    // A competing SQLite transaction cannot interleave with admission. No second application authority is created.
    const competitor = new Database(filename);
    db.$client.pragma("busy_timeout = 0");
    const fresh = {...key,operationId:issue()};
    try {
      competitor.exec("BEGIN IMMEDIATE");
      assert.throws(()=>reserveReceipt(db,fresh,life),{code:"SQLITE_BUSY"});
      assert.equal(findReceipt(db,fresh),undefined);
    } finally { competitor.exec("ROLLBACK"); competitor.close(); }
    const batches = Array.from({length:10},()=>time(()=>assert.equal(life.compact(actor).removed,250)));
    assert.equal(life.preview().total,n-2500);
    assert.equal(life.preview().reserved,n/20);
    assert.equal(life.preview().reclaimable,n-n/20-2500);
    assert.equal(reserveReceipt(db,fresh,life).fresh,true);
    assert.throws(()=>reserveReceipt(db,{...fresh,operationId:retiredKey},life),{code:"operation_identity_retired"});
    db.$client.pragma("wal_checkpoint(TRUNCATE)");
    console.log("RECEIPT_CAPACITY " + JSON.stringify({n,seedMs,previewMedianMs:median(previewMs),batchMedianMs:median(batches),batchMaxMs:Math.max(...batches),samples:10,removed:2500,unresolved:n/20,dbBytes:fs.statSync(filename).size,node:process.version,platform:process.platform,arch:process.arch,sqlite:db.$client.prepare("select sqlite_version() as v").get()}));
  } finally { if (db.$client.open) db.$client.close(); }
};
const recovery = async () => {
  const data = path.join(root,"recovery-data");
  const statePath = path.join(root,"launch.json");
  const filename = path.join(data,"nootion.db");
  const lock = statePath+".lock";
  const binary = path.resolve(import.meta.dirname,"../dist/index.js");
  const write = (mode:"normal"|"hold") => fs.writeFileSync(statePath,JSON.stringify({contractVersion:2,mode,evidenceRef:"synthetic",maintenanceAllowed:false}));
  const run = (args:string[]=[],extra:Record<string,string>={}) => spawnSync(process.execPath,[binary,...args],{env:{...env,DATA_DIR:data,NOOTION_RECEIPT_LAUNCH_STATE:statePath,...extra},encoding:"utf8",timeout:15000});
  assert.notEqual(run().status,0);
  assert.equal(fs.existsSync(filename),false);
  write("hold");
  assert.notEqual(run().status,0);
  assert.equal(fs.existsSync(filename),false);
  write("normal");
  const normalBoot = async (extra: Record<string,string> = {}, verify?: (port: number) => Promise<void>) => {
  const child = spawn(process.execPath,[binary],{env:{...env,DATA_DIR:data,NOOTION_RECEIPT_LAUNCH_STATE:statePath,...extra},stdio:["ignore","pipe","pipe"]});
  let output="";
  try {
    const port = await new Promise<number>((resolve,reject)=>{
      const timer=setTimeout(()=>reject(new Error("synthetic normal startup timed out: "+output.slice(-500))),15000);
      child.stdout.on("data",chunk=>{
        output+=String(chunk);
        const match=output.match(/Server listening at http:\/\/127\.0\.0\.1:(\d+)/);
        if(match){clearTimeout(timer);resolve(Number(match[1]));}
      });
      child.stderr.on("data",chunk=>{output+=String(chunk);});
      child.once("exit",code=>{clearTimeout(timer);reject(new Error("startup exit "+code+": "+output.slice(-500)));});
    });
    assert.equal((await fetch("http://127.0.0.1:"+port+"/api/health")).status,200);
    if (verify) await verify(port);
  } finally { if(child.exitCode===null){child.kill("SIGTERM"); await once(child,"exit");} }
  assert.equal(fs.existsSync(lock),false);
  };
  await normalBoot({}, async () => { assert.notEqual(run().status,0); });
  // A failure after migration/preflight keeps the exclusive boundary. No automatic takeover.
  assert.notEqual(run([], { BULK_RECEIPT_RETENTION_DAYS:"0" }).status,0);
  assert.equal(fs.existsSync(lock),true);
  assert.notEqual(run().status,0);
  fs.rmdirSync(lock); // isolated stopped child; explicit fixture-only cleanup.
  // Restore an actual earlier SQLite snapshot, with a retained terminal and pending reservation.
  const snapshot = path.join(root, "recovery-snapshot.db");
  const scope = { userId: "synthetic", databaseId: "synthetic-db" };
  const db = openDb(filename);
  let now = 0;
  const life = new BulkLifecycle(db, 1, false, () => now);
  const key = (operationId: string) => ({ ...scope, operationId, kind: "create" as const, rowId: randomUUID(), digest: "synthetic" });
  const ids = life.issue(scope, [target, target, target]).operationIds;
  const retained = key(ids[0]!), pending = key(ids[1]!), later = key(ids[2]!);
  reserveReceipt(db, retained, life); completeReceipt(db, retained, "a".repeat(64), life);
  reserveReceipt(db, pending, life);
  const oldDeadline = findReceipt(db, retained)!.deadline!;
  await db.$client.backup(snapshot);
  reserveReceipt(db, later, life);
  life.close(); db.$client.close();
  write("hold");
  for (const suffix of ["-wal", "-shm"]) fs.rmSync(filename + suffix, { force: true });
  fs.copyFileSync(snapshot, filename);
  const checked=run(["--receipt-recovery-check"]);
  assert.equal(checked.status,0,checked.stderr);
  assert.equal(JSON.parse(checked.stdout).integrity,"ok");
  const prepared=run(["--receipt-recovery-prepare"]);
  assert.equal(prepared.status,0,prepared.stderr);
  assert.equal(JSON.parse(prepared.stdout).extended,1);
  assert.notEqual(run().status,0);
  const restored = new Database(filename, { readonly: true });
  try {
    const row = restored.prepare("select deadline from bulk_row_receipts where operation_id=?").get(retained.operationId) as { deadline: number };
    assert.ok(row.deadline > oldDeadline);
    assert.equal(restored.prepare("select phase from bulk_row_receipts where operation_id=?").pluck().get(pending.operationId),"reserved");
    assert.equal(restored.prepare("select phase from bulk_row_receipts where operation_id=?").get(later.operationId),undefined);
  } finally { restored.close(); }
  assert.equal(fs.existsSync(lock),false);
  write("normal"); // synthetic authorized release, not a production action
  const launch = acquireReceiptLaunch(data,statePath,"normal");
  const released = openDb(filename);
  try {
    const fresh = new BulkLifecycle(released,90,false,()=>++now);
    assert.equal(reserveReceipt(released,retained,fresh).fresh,false);
    assert.throws(()=>reserveReceipt(released,later,fresh),{code:"operation_identity_retired"});
    assert.equal(findReceipt(released,pending)?.phase,"reserved");
    fresh.close();
  } finally { released.$client.close(); launch.release(); }
  console.log("RECEIPT_RECOVERY "+JSON.stringify({missingAndHeldBeforeDb:true,normalHealth:true,overlapRefused:true,failedStartLockRetained:true,offlineCheck:true,offlinePrepare:true,holdNotReleased:true,actualSnapshotRestore:true,deadlineExtended:true,pendingPreserved:true,explicitReleaseRetiresAbsentOldIdentity:true}));

  // Restore a genuinely pre-0052 database under hold. A later lower config/release record
  // must not erase the longer floor already approved and prepared offline.
  const legacyMigrations = path.join(root, "legacy-migrations");
  const migrations = path.resolve(import.meta.dirname, "../migrations");
  fs.cpSync(migrations, legacyMigrations, { recursive: true, filter: source => !path.basename(source).startsWith("0052_") });
  const journalPath = path.join(legacyMigrations, "meta", "_journal.json");
  const journal = JSON.parse(fs.readFileSync(journalPath, "utf8"));
  journal.entries = journal.entries.filter((entry: { tag: string }) => !entry.tag.startsWith("0052_"));
  fs.writeFileSync(journalPath, JSON.stringify(journal));
  const legacyFile = path.join(root, "legacy-snapshot.db");
  const oldEnv = process.env.MIGRATIONS_DIR;
  process.env.MIGRATIONS_DIR = legacyMigrations;
  let legacy: ReturnType<typeof openDb>;
  try { legacy = openDb(legacyFile); }
  finally { if (oldEnv === undefined) delete process.env.MIGRATIONS_DIR; else process.env.MIGRATIONS_DIR = oldEnv; }
  const legacyIds = [randomUUID(),randomUUID(),randomUUID()];
  try {
    assert.equal(legacy.$client.prepare("select name from sqlite_master where name='bulk_receipt_state'").get(),undefined);
    const insert = legacy.$client.prepare("insert into bulk_row_receipts (user_id,database_id,operation_id,kind,row_id,digest,phase,historical_revision) values (?,?,?,?,?,?,?,?)");
    for (const [i,phase] of ["committed","conflict","reserved"].entries()) {
      insert.run(scope.userId,scope.databaseId,legacyIds[i],"create",randomUUID(),"a".repeat(64),phase,phase==="committed"?"b".repeat(64):null);
    }
  } finally { legacy.$client.close(); }
  const floor = 120 * ADMISSION_MS;
  fs.writeFileSync(statePath,JSON.stringify({contractVersion:2,mode:"hold",evidenceRef:"synthetic-legacy-restore",maintenanceAllowed:false,retentionFloorMs:floor}));
  for (const suffix of ["-wal", "-shm"]) fs.rmSync(filename + suffix, { force: true });
  fs.copyFileSync(legacyFile,filename);
  const legacyPrepared = run(["--receipt-recovery-prepare"], { BULK_RECEIPT_RETENTION_DAYS:"90" });
  assert.equal(legacyPrepared.status,0,legacyPrepared.stderr);
  assert.deepEqual(JSON.parse(legacyPrepared.stdout),{extended:2,legacyInitializationPending:true});
  // Repeated preparation with a shorter interval must be monotone as well.
  write("hold");
  const repeated = run(["--receipt-recovery-prepare"], { BULK_RECEIPT_RETENTION_DAYS:"10" });
  assert.equal(repeated.status,0,repeated.stderr);
  assert.deepEqual(JSON.parse(repeated.stdout),{extended:0,legacyInitializationPending:true});
  write("normal");
  await normalBoot({ BULK_RECEIPT_RETENTION_DAYS:"1" });
  const legacyRestored = new Database(filename, { readonly: true });
  try {
    const row = legacyRestored.prepare("select phase,deadline,resolved_at,policy_version from bulk_row_receipts where operation_id=?");
    assert.deepEqual(row.get(legacyIds[0]),{phase:"committed",deadline:floor,resolved_at:0,policy_version:1});
    assert.deepEqual(row.get(legacyIds[1]),{phase:"conflict",deadline:floor,resolved_at:0,policy_version:1});
    assert.deepEqual(row.get(legacyIds[2]),{phase:"reserved",deadline:null,resolved_at:null,policy_version:null});
    assert.equal(legacyRestored.prepare("select retention_days from bulk_receipt_state where id=1").pluck().get(),1);
  } finally { legacyRestored.close(); }
  console.log("RECEIPT_LEGACY_FLOOR "+JSON.stringify({preV2Snapshot:true,preparedFloorDays:120,firstBootRetentionDays:1,repeatedPreparationPreservesFloor:true,terminalDeadlinesPreserved:true,pendingUnchanged:true}));
};
try { await capacity(10000); await capacity(100000); await recovery(); }
finally { fs.rmSync(root,{recursive:true,force:true}); }
