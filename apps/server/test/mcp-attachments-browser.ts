import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import WebSocket from "ws";
import { Client as McpClient } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { openDb } from "../src/db/index.js";
import { setupAdmin } from "./helpers.js";

async function eventually<T>(fn: () => Promise<T | undefined>, message: string): Promise<T> {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    const result = await fn();
    if (result !== undefined) return result;
    await sleep(200);
  }
  throw new Error(message);
}

const root = await fs.mkdtemp(path.join(os.tmpdir(), "nootion-mcp-browser-"));
const dataDir = path.join(root, "data");
const profile = path.join(root, "chrome");
const config = loadConfig({
  APP_SECRET: "synthetic-browser-test-secret", APP_URL: "http://localhost:3000",
  DATA_DIR: dataDir, WEB_DIR: path.resolve(import.meta.dirname, "../../web/dist"),
  DEMO_PAGE: "false", UPDATE_CHECK: "false",
});
const dbFile = path.join(dataDir, "nootion.db");
let app = await buildApp({ db: openDb(dbFile), config });
let client: McpClient | undefined;
let browser: ReturnType<typeof spawn> | undefined;
let socket: WebSocket | undefined;
try {
  let base = await app.listen({ port: 0, host: "127.0.0.1" });
  const admin = await setupAdmin(app);
  const workspaceId = await admin.personalWorkspace();
  const bearer = (await admin.post("/api/tokens", { name: "Browser smoke", workspaceIds: [workspaceId], readOnly: false, expiresInDays: null })).json().token;
  async function connect() {
    const c = new McpClient({ name: "browser-smoke", version: "1.0.0" });
    await c.connect(new StreamableHTTPClientTransport(new URL(base + "/mcp"), { requestInit: { headers: { authorization: "Bearer " + bearer } } }));
    return c;
  }
  async function call(name: string, args: Record<string, unknown>) {
    const response = await client!.callTool({ name, arguments: args }) as { isError?: boolean; content: { text: string }[] };
    assert(!response.isError, name + " failed");
    return JSON.parse(response.content[0]!.text);
  }
  client = await connect();
  const database = await call("create_database", { spaceId: workspaceId, title: "Synthetic attachments", columns: [{ name: "Image", type: "file" }, { name: "Score", type: "number" }, { name: "Group", type: "text" }] });
  const title = database.columns.find((p: { type: string }) => p.type === "title").name;
  const row = await call("add_database_row", { databaseId: database.id, values: { [title]: "Synthetic row", Score: 10, Group: "A" } });
  const bytes = await fs.readFile(path.join(import.meta.dirname, "fixtures/invoice.png"));
  const attachment = await call("upload_attachment", { pageId: row.id, filename: "invoice.png", mimeType: "image/png", data: bytes.toString("base64") });
  await call("update_database_row", { databaseId: database.id, rowId: row.id, values: { Image: [{ id: attachment.id, name: attachment.filename }] } });
  const score = database.columns.find((p: { name: string }) => p.name === "Score").id;
  const group = database.columns.find((p: { name: string }) => p.name === "Group").id;
  const low = await call("add_database_row", { databaseId: database.id, values: { [title]: "Low score row", Score: 2, Group: "B" } });
  const filtered = await call("create_database_view", { databaseId: database.id, name: "High scores", type: "table" });
  await call("update_database_view", { databaseId: database.id, viewId: filtered.id, config: { filters: [{ propertyId: score, operator: "gt", value: 5 }] } });
  const gallery = await call("create_database_view", { databaseId: database.id, name: "Gallery", type: "gallery" });
  await call("update_database_view", { databaseId: database.id, viewId: gallery.id, config: { cardSize: "large", showPreview: true } });
  const dashboard = await call("create_page", { spaceId: workspaceId, title: "Synthetic dashboard" });
  await call("append_database_chart", { pageId: dashboard.id, databaseId: database.id, viewId: filtered.id, kind: "bar", groupBy: group, measure: score });
  const publications = await call("create_database", { spaceId: workspaceId, title: "Synthetic publications", columns: [{ name: "Published", type: "date" }, { name: "Score", type: "number" }, { name: "Category", type: "text" }] });
  const pubTitle = publications.columns.find((p: { type: string }) => p.type === "title").name;
  const property = (name: string) => publications.columns.find((p: { name: string }) => p.name === name).id;
  const date = property("Published");
  const pubScore = property("Score");
  const category = property("Category");
  const today = new Date();
  const day = (d: Date) => [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("-");
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  const recent = await call("add_database_row", { databaseId: publications.id, values: { [pubTitle]: "Recent article", Published: { start: day(today) }, Score: 9, Category: "A" } });
  const earlier = await call("add_database_row", { databaseId: publications.id, values: { [pubTitle]: "Earlier article", Published: { start: day(yesterday) }, Score: 7, Category: "B" } });
  const omitted = await call("add_database_row", { databaseId: publications.id, values: { [pubTitle]: "Omitted article", Published: { start: day(today) }, Score: 1, Category: "B" } });
  const pubDashboard = await call("create_page", { spaceId: workspaceId, title: "Linked dashboard", markdown: "Editorial introduction.\n\nEditorial conclusion." });
  const linkedArgs = { pageId: pubDashboard.id, databaseId: publications.id };
  const pubOriginal = await call("list_database_views", { databaseId: publications.id });
  const empty = await call("list_linked_database_views", { pageId: pubDashboard.id });
  const table = await call("create_linked_database_view", { ...linkedArgs, linkId: "publications-table", name: "Latest", type: "table", placement: { index: 1, expectedRevision: empty.revision }, config: { filters: [{ propertyId: pubScore, operator: "gt", value: 5 }], sorts: [{ propertyId: date, direction: "desc" }], columns: [{ propertyId: pubScore, hidden: true }] } });
  await call("create_linked_database_view", { ...linkedArgs, linkId: "publications-calendar", name: "Publication dates", type: "calendar", config: { dateProperty: date, filters: [{ propertyId: pubScore, operator: "gt", value: 5 }] } });
  for (const [type, name, config] of [["board", "By category", { groupBy: category }], ["list", "Publication list", {}], ["gallery", "Publication gallery", { cardSize: "large" }], ["timeline", "Publication timeline", { dateProperty: date }]] as const) {
    await call("add_linked_database_view", { ...linkedArgs, linkId: "publications-table", requestId: type, type, name, config });
  }
  await call("update_linked_database_view", { ...linkedArgs, linkId: "publications-table", viewId: table.views[0].id, name: "Latest articles" });
  const expectedLinked = (await call("list_linked_database_views", { pageId: pubDashboard.id })).blocks;
  const cookie = admin.cookie;
  await client.close();
  client = undefined;
  await app.close();
  app.db.$client.close();
  app = await buildApp({ db: openDb(dbFile), config });
  base = await app.listen({ port: 0, host: "127.0.0.1" });
  client = await connect();
  const result = await call("download_attachment", { attachmentId: attachment.id });
  assert.equal(result.total, bytes.length);
  assert.equal(result.nextOffset, null);
  assert.equal(result.sha256, createHash("sha256").update(bytes).digest("hex"));
  assert.deepEqual(Buffer.from(result.data, "base64"), bytes);
  const rows = await call("query_database", { databaseId: database.id });
  assert.deepEqual(rows.rows.find((r: { id: string }) => r.id === row.id).values.Image, ["invoice.png"]);
  console.log("MCP attachment and row association survived database/server restart.");
  assert.deepEqual((await call("list_linked_database_views", { pageId: pubDashboard.id })).blocks, expectedLinked);
  assert.deepEqual(await call("list_database_views", { databaseId: publications.id }), pubOriginal);
  console.log("Linked block identities and independent local tabs survived database/server restart.");

  browser = spawn(process.env.CHROME_BIN ?? "google-chrome", ["--headless", "--window-size=1280,900", "--no-sandbox", "--disable-dev-shm-usage", "--disable-background-networking", "--remote-debugging-port=0", "--user-data-dir=" + profile, "about:blank"], { stdio: "ignore" });
  browser.on("error", () => {});
  const port = await eventually(async () => {
    try { return (await fs.readFile(path.join(profile, "DevToolsActivePort"), "utf8")).split("\n")[0]; } catch { return undefined; }
  }, "Chrome did not start");
  const targets = await (await fetch("http://127.0.0.1:" + port + "/json/list")).json() as { type: string; webSocketDebuggerUrl: string }[];
  const target = targets.find((t) => t.type === "page");
  assert(target, "Chrome page missing");
  socket = new WebSocket(target.webSocketDebuggerUrl);
  await once(socket, "open");
  let seq = 0;
  async function cdp(method: string, params: Record<string, unknown> = {}) {
    const id = ++seq;
    return new Promise<any>((resolve, reject) => {
      const timer = setTimeout(() => { socket!.off("message", handler); reject(new Error(method + " timed out")); }, 10_000);
      function handler(raw: WebSocket.RawData) {
        const reply = JSON.parse(raw.toString());
        if (reply.id !== id) return;
        clearTimeout(timer);
        socket!.off("message", handler);
        if (reply.error) reject(new Error(method + " failed"));
        else resolve(reply.result);
      }
      socket!.on("message", handler);
      socket!.send(JSON.stringify({ id, method, params }));
    });
  }
  await cdp("Page.enable");
  const eq = cookie.indexOf("=");
  assert(eq > 0, "Session cookie missing");
  const set = await cdp("Network.setCookie", { name: cookie.slice(0, eq), value: cookie.slice(eq + 1), url: base, path: "/" });
  assert(set.success, "Browser authentication cookie rejected");
  await cdp("Page.navigate", { url: base + "/page/" + database.id });
  const href = "/api/attachments/" + attachment.id;
  async function visible(expression: string) {
    return eventually(async () => {
      try {
        const result = await cdp("Runtime.evaluate", { expression, returnByValue: true });
        return result.result.value === true ? true : undefined;
      } catch { return undefined; }
    }, "Expected browser rendering was not observed");
  }
  await visible("Array.from(document.querySelectorAll('a')).some(a => a.getAttribute('href') === " + JSON.stringify(href) + " && a.textContent.includes('invoice.png') && a.getBoundingClientRect().width > 0)");
  await cdp("Page.navigate", { url: base + href });
  await visible("Array.from(document.images).some(i => i.complete && i.naturalWidth > 0 && i.naturalHeight > 0 && i.getBoundingClientRect().width > 0)");
  console.log("Chromium rendered the native file cell and decoded the original PNG.");
  await cdp("Page.navigate", { url: base + "/page/" + database.id });
  async function selectTab(name: string) {
    await visible("(() => { const t = Array.from(document.querySelectorAll('[role=tab]')).find(t => t.textContent.trim() === " + JSON.stringify(name) + "); if (!t) return false; if (t.getAttribute('aria-selected') !== 'true') t.click(); return true; })()");
  }
  await selectTab("High scores");
  const highSelector = '[data-row-id="' + row.id + '"]';
  const lowSelector = '[data-row-id="' + low.id + '"]';
  await visible("!!document.querySelector(" + JSON.stringify(highSelector) + ") && !document.querySelector(" + JSON.stringify(lowSelector) + ")");
  await selectTab("Gallery");
  await visible("!!document.querySelector('[data-card-size=large] article[aria-label=\"Synthetic row\"] [data-preview]') && !!document.querySelector('[data-card-size=large] article[aria-label=\"Low score row\"]')");
  await cdp("Page.navigate", { url: base + "/page/" + dashboard.id });
  await visible("(() => { const c = document.querySelector('[data-chart=bar]'); return !!c && /A/.test(c.textContent) && /10/.test(c.textContent) && !/B/.test(c.textContent); })()");
  await call("update_database_row", { databaseId: database.id, rowId: row.id, values: { Score: 13 } });
  await cdp("Page.reload");
  await visible("(() => { const c = document.querySelector('[data-chart=bar]'); return !!c && /A/.test(c.textContent) && /13/.test(c.textContent); })()");
  console.log("Chromium verified filtered table, gallery layout and recalculated native chart.");
  await cdp("Page.navigate", { url: base + "/page/" + pubDashboard.id });
  await visible("(() => { const blocks = document.querySelectorAll('[data-linked-view]'); return blocks.length === 2 && document.body.textContent.includes('Editorial introduction.') && document.body.textContent.includes('Editorial conclusion.'); })()");
  const firstLinked = "document.querySelectorAll('[data-linked-view]')[0]";
  const secondLinked = "document.querySelectorAll('[data-linked-view]')[1]";
  await visible("(() => { const b = " + firstLinked + "; const ids = [...b.querySelectorAll('[data-row-id]')].map(e => e.getAttribute('data-row-id')); return ids.indexOf(" + JSON.stringify(recent.id) + ") >= 0 && ids.indexOf(" + JSON.stringify(earlier.id) + ") > ids.indexOf(" + JSON.stringify(recent.id) + ") && !ids.includes(" + JSON.stringify(omitted.id) + "); })()");
  await visible("(() => { const b = " + secondLinked + "; const ids = [...b.querySelectorAll('[role=grid] [data-row]')].map(e => e.getAttribute('data-row')); return ids.includes(" + JSON.stringify(recent.id) + ") && !ids.includes(" + JSON.stringify(omitted.id) + "); })()");
  async function linkedTab(name: string) {
    await visible("(() => { const b = " + firstLinked + "; const t = Array.from(b.querySelectorAll('[role=tab]')).find(t => t.textContent.trim() === " + JSON.stringify(name) + "); if (!t) return false; if (t.getAttribute('aria-selected') !== 'true') { t.click(); return false; } return true; })()");
  }
  async function linkedHas(selector: string) {
    await visible("!!(" + firstLinked + ").querySelector(" + JSON.stringify(selector) + ")");
    console.log("Verified linked view selector: " + selector);
  }
  await linkedTab("By category");
  await linkedHas('section article[aria-label="Recent article"]');
  await linkedTab("Publication list");
  await linkedHas('ul li[aria-label="Recent article"]');
  await linkedTab("Publication gallery");
  await linkedHas('[data-card-size=large] article[aria-label="Recent article"]');
  await linkedTab("Publication timeline");
  await linkedHas('[data-timeline] [data-row="' + recent.id + '"]');
  console.log("Chromium verified all six native linked view types, source sharing, local filters, date configuration and editorial preservation.");

} finally {
  socket?.close();
  if (browser && browser.exitCode === null && browser.signalCode === null) {
    const exited = once(browser, "exit");
    browser.kill("SIGTERM");
    await Promise.race([exited, sleep(3000)]);
    if (browser.exitCode === null && browser.signalCode === null) {
      browser.kill("SIGKILL");
      await exited;
    }
  }
  await client?.close();
  // Chromium's last collaborative session may still be flushing its document after the
  // process exits. Keep SQLite and the server alive until Hocuspocus has finished storing
  // and unloading every document, including its final history snapshot.
  await eventually(async () => app.collab.documents.size === 0 && app.collab.sockets.size === 0 ? true : undefined,
    "Collaborative documents did not unload before database shutdown");
  await app.close();
  app.db.$client.close();
  await fs.rm(root, { recursive: true, force: true });
  console.log("Browser, collaborative documents and database shut down cleanly.");
}
