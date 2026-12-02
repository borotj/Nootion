// Same disposable source and native HTTP path for both immutable revisions.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { openDb } from "../src/db/index.js";
import { setupAdmin } from "./helpers.js";
import { fakeNotion } from "./notion-fake.js";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nootion-fidelity-probe-"));
const notion = fakeNotion();
notion.enableViews();
const base = await notion.start();
const db = openDb(":memory:");
const app = await buildApp({ db, config: loadConfig({
  APP_SECRET: "synthetic-fidelity-comparison-secret", APP_URL: "http://localhost:3000", DATA_DIR: dir,
  DEMO_PAGE: "false", UPDATE_CHECK: "false", NOTION_API_URL: base, NOTION_REQUEST_INTERVAL: "0",
}) });
try {
  const admin = await setupAdmin(app);
  const workspaceId = await admin.personalWorkspace();
  const started = await admin.post("/api/import/notion", { workspaceId, token: "secret_good_token" });
  assert.equal(started.statusCode, 200, started.body);
  let done = false;
  for (let i = 0; i < 500; i++) {
    const res = await admin.get("/api/import/notion?workspaceId=" + workspaceId);
    const job = res.json().job;
    if (job.status !== "running") {
      assert.equal(job.status, "done", JSON.stringify(job));
      done = true;
      break;
    }
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  assert.ok(done, "Import did not finish");
  const pages = (await admin.get("/api/workspaces/" + workspaceId + "/pages")).json().pages as { id: string; title: string; kind: string }[];
  const source = pages.find(p => p.title === "Synthetic view source" && p.kind === "database");
  const host = pages.find(p => p.title === "Home");
  assert.ok(source && host, "Fixture database and host must exist");
  const dbResponse = await admin.get("/api/databases/" + source.id);
  assert.equal(dbResponse.statusCode, 200, dbResponse.body);
  const database = dbResponse.json().database;
  const score = database.properties.find((p: { name: string }) => p.name === "Score").id;
  const status = database.properties.find((p: { name: string }) => p.name === "Status").id;
  const linkedResponse = await admin.get("/api/pages/" + host.id + "/linked-database-views");
  assert.equal(linkedResponse.statusCode, 200, linkedResponse.body);
  const blocks = linkedResponse.json().blocks as { databaseId: string; views: { name: string; type: string }[] }[];
  const linked = blocks.filter(b => b.databaseId === source.id);
  console.log("NOTION_FIDELITY " + JSON.stringify({
    versions: notion.observedVersions(),
    sourceDatabases: pages.filter(p => p.title === "Synthetic view source").length,
    duplicateLinkedDatabases: pages.filter(p => p.title === "Synthetic linked source").length,
    rows: database.rows.map((r: { title: string; values: Record<string, unknown> }) =>
      ({ title: r.title, score: r.values[score] ?? null, status: r.values[status] ?? null }))
      .sort((a: { title: string }, b: { title: string }) => a.title.localeCompare(b.title)),
    ordinary: database.views.map((v: { name: string; type: string }) => ({ name: v.name, type: v.type })),
    linked: linked.flatMap(b => b.views.map(v => ({ name: v.name, type: v.type }))),
  }));
} finally {
  await app.close();
  db.$client.close();
  await notion.stop();
  fs.rmSync(dir, { recursive: true, force: true });
}
