import { eq } from "drizzle-orm";
import { databaseProperties } from "../src/db/schema.js";
import { CONTENT_VERSION, CONTENT_VERSION_HEADER } from "@nootion/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import * as Y from "yjs";
import { setProsemirrorJSON } from "../src/collab.js";
import { Client, makeApp, setupAdmin } from "./helpers.js";

let app: FastifyInstance;
let owner: Client;
let inside: string;
let outside: string;
let near: { id: string; title: string };
let far: { id: string; title: string };
let page: string;
let token: string;
let reader: string;

async function database(workspaceId: string) {
  const d = (await owner.post("/api/databases", { workspaceId, parentId: null, title: "Demo" })).json().database;
  return { id: d.id as string, title: d.properties.find((p: { type: string }) => p.type === "title").id as string };
}
// The sync routes also expect the blocks the calling app knows (CONTENT_VERSION), as the desktop app sends them.
const as = (t: string) => (method: "GET" | "POST" | "PUT" | "PATCH", url: string, payload?: object) =>
  app.inject({ method, url, headers: { authorization: `Bearer ${t}`, [CONTENT_VERSION_HEADER]: String(CONTENT_VERSION) }, ...(payload ? { payload } : {}) });

beforeEach(async () => {
  app = await makeApp();
  owner = await setupAdmin(app);
  inside = (await owner.post("/api/workspaces", { name: "In" })).json().workspace.id;
  outside = (await owner.post("/api/workspaces", { name: "Out" })).json().workspace.id;
  near = await database(inside);
  far = await database(outside);
  page = await owner.createPage(inside, "Entry");
  const make = async (readOnly: boolean) => (await owner.post("/api/tokens", { name: "Agent", workspaceIds: [inside], readOnly, expiresInDays: null })).json().token as string;
  token = await make(false);
  reader = await make(true);
});
afterEach(async () => { await app.close(); });

const form = { title: "Entry", fields: [{ id: "f1", label: "What", type: "text", required: true }] };
const addRow = (db = near, value = "{{form.What}}") => ({ type: "add_row", databaseId: db.id, values: { [db.title]: value } });
const create = (steps: object[] = [addRow()], extra: object = {}) => as(token)("POST", `/api/pages/${page}/button-blocks`, { label: "Add", form, steps, ...extra });
const list = async (t = token) => (await as(t)("GET", `/api/pages/${page}/button-blocks`)).json();

describe("form buttons for agents", () => {
  it("a button made with a token is filled in by a signed-in person", async () => {
    const made = await create();
    expect(made.statusCode, made.body).toBe(200);
    const { blockId } = made.json();
    const run = await owner.post("/api/buttons/run", { now: "2026-01-02T03:04", source: { kind: "block", pageId: page, blockId }, form: { f1: "Picnic" } });
    expect(run.statusCode, run.body).toBe(200);
    expect((await owner.post(`/api/databases/${near.id}/query`, {})).json().rows.map((r: { title: string }) => r.title)).toEqual(["Picnic"]);
    expect((await list()).blocks).toMatchObject([{ blockId, label: "Add", steps: [{ type: "add_row" }] }]);
  });

  it("changes a button at a fresh revision only", async () => {
    const { blockId } = (await create()).json();
    const { revision } = await list();
    const patch = (body: object) => as(token)("PATCH", `/api/pages/${page}/button-blocks`, { blockId, ...body });
    expect((await patch({ label: "Send", expectedRevision: "0".repeat(64) })).statusCode).toBe(409);
    const ok = await patch({ label: "Send", expectedRevision: revision });
    expect(ok.statusCode, ok.body).toBe(200);
    expect((await list()).blocks[0]).toMatchObject({ label: "Send", form: { title: "Entry" } });
  });

  it("refuses what would reach further than the token", async () => {
    for (const steps of [[addRow(far)], [addRow(near, "{{= 1 + 1}}")], [addRow(near, "{{calc.x.count_all}}")], [{ type: "webhook", url: "https://example.org/hook" }], [{ type: "open", url: "https://example.org" }]]) {
      expect((await create(steps)).statusCode, JSON.stringify(steps)).toBeGreaterThanOrEqual(400);
    }
    expect((await list()).blocks).toEqual([]);
    expect((await as(reader)("POST", `/api/pages/${page}/button-blocks`, { label: "Add", form, steps: [addRow()] })).statusCode).toBe(403);
    await owner.patch(`/api/pages/${page}`, { locked: true });
    expect((await create()).statusCode).toBe(423);
  });

  it("applies the same limit to the other ways a token writes a button", async () => {
    const block = (steps: object[]) => ({ type: "doc", content: [{ type: "buttonBlock", attrs: { id: "b1", config: { label: "Go", steps, form: null } } }] });
    for (const method of ["PUT", "POST"] as const) expect((await as(token)(method, `/api/pages/${page}/content`, { content: block([addRow(far)]) })).statusCode).toBeGreaterThanOrEqual(400);
    expect((await as(token)("POST", "/api/pages", { workspaceId: inside, title: "n", content: block([addRow(far)]) })).statusCode).toBeGreaterThanOrEqual(400);
    const column = await as(token)("POST", `/api/databases/${near.id}/properties`, { name: "Go", type: "button", config: { button: { label: "Go", steps: [addRow(far)] } } });
    expect(column.statusCode).toBeGreaterThanOrEqual(400);
    // A button a person set up can be written back unchanged, but not altered.
    const hook = block([{ type: "webhook", url: "https://example.org/hook" }]);
    await owner.put(`/api/pages/${page}/content`, { content: hook });
    expect((await as(token)("PUT", `/api/pages/${page}/content`, { content: hook })).statusCode).toBe(200);
    expect((await as(token)("PUT", `/api/pages/${page}/content`, { content: block([{ type: "webhook", url: "https://example.org/other" }]) })).statusCode).toBeGreaterThanOrEqual(400);
    const { revision } = await list();
    expect((await as(token)("PATCH", `/api/pages/${page}/button-blocks`, { blockId: "b1", label: "x", expectedRevision: revision })).statusCode).toBeGreaterThanOrEqual(400);
    expect((await list()).blocks[0].steps).toEqual([{ type: "webhook" }]);
  });

  it("lets a token write neither page content into a step, nor alter an older webhook column", async () => {
    const copy = await create([addRow(near, "{{ page.content }}")]);
    expect(copy.statusCode).toBeGreaterThanOrEqual(400);
    // Line breaks inside the braces are no way around it.
    expect((await create([addRow(near, "{{\n= 20 + 22}}")])).statusCode).toBeGreaterThanOrEqual(400);
    const config = { button: { label: "Go", steps: [{ type: "webhook", url: "https://example.org/hook" }] } };
    const made = (await owner.post(`/api/databases/${near.id}/properties`, { name: "Go", type: "button", config })).json();
    const property = made.property ?? made.database.properties.find((p: { name: string }) => p.name === "Go");
    // Saved before webhooks could be signed: no `sign` at all.
    const stored = app.db.select().from(databaseProperties).where(eq(databaseProperties.id, property.id)).get()!.config as typeof config;
    delete (stored.button.steps[0] as { sign?: boolean }).sign;
    app.db.update(databaseProperties).set({ config: stored }).where(eq(databaseProperties.id, property.id)).run();
    const same = await as(token)("PATCH", `/api/databases/${near.id}/properties/${property.id}`, { config: stored });
    expect(same.statusCode, same.body).toBe(200);
  });

  it("keeps a button pushed by sync with a token to the steps the token may write", async () => {
    const changes = (await as(token)("GET", `/api/sync/${inside}/changes`)).json().changes;
    const data = changes.find((c: { entity: string; id: string }) => c.entity === "page" && c.id === page).data;
    const doc = new Y.Doc();
    setProsemirrorJSON(doc, { type: "doc", content: [{ type: "buttonBlock", attrs: { id: "s1", config: { label: "Go", color: "default", form: null, steps: [addRow(), addRow(far)] } } }] });
    const content = Buffer.from(Y.encodeStateAsUpdate(doc)).toString("base64");
    const pushed = await as(token)("POST", `/api/sync/${inside}/push`, { peer: "peer-test-1", changes: [{ entity: "page", id: page, data: { ...data, content } }] });
    expect(pushed.statusCode, pushed.body).toBe(200);
    expect((await list()).blocks[0].steps).toMatchObject([{ type: "add_row", databaseId: near.id }]);
    expect((await list()).blocks[0].steps).toHaveLength(1);
  });

  it("is offered through MCP", async () => {
    const mcp = async (t: string, method: string, params: object) => {
      const res = await app.inject({ method: "POST", url: "/mcp", headers: { authorization: `Bearer ${t}`, accept: "application/json, text/event-stream" }, payload: { jsonrpc: "2.0", id: 1, method, params } });
      const body = res.body.startsWith("{") ? res.body : res.body.split("data: ")[1]!;
      return JSON.parse(body).result;
    };
    const names = async (t: string) => (await mcp(t, "tools/list", {})).tools.map((x: { name: string }) => x.name).filter((n: string) => n.includes("form_button"));
    expect(await names(reader)).toEqual(["list_form_buttons"]);
    expect(await names(token)).toEqual(["list_form_buttons", "create_form_button", "update_form_button"]);
    const call = (name: string, args: object) => mcp(token, "tools/call", { name, arguments: args });
    const made = await call("create_form_button", { pageId: page, label: "Add", form, steps: [addRow()] });
    expect(made.isError, JSON.stringify(made)).toBeFalsy();
    const { blockId } = JSON.parse(made.content[0].text);
    const listed = JSON.parse((await call("list_form_buttons", { pageId: page })).content[0].text);
    expect((await call("update_form_button", { pageId: page, blockId, label: "Send", expectedRevision: listed.revision })).isError).toBeFalsy();
    expect((await list()).blocks[0].label).toBe("Send");
  });

  it("puts a button before the empty line at the end of the page, next to the one before it", async () => {
    const content = async () => (await owner.get(`/api/pages/${page}/content`)).json().content.content as { type: string; attrs?: object }[];
    const types = async () => (await content()).map((n) => n.type);
    await create();
    expect(await types()).toEqual(["buttonBlock"]);
    // The editor keeps an empty line after a last block that is not text.
    await owner.put(`/api/pages/${page}/content`, { content: { type: "doc", content: [...(await content()), { type: "paragraph" }] } });
    await create();
    expect(await types()).toEqual(["buttonBlock", "buttonBlock", "paragraph"]);
  });

  it("keeps how a button sits on its line", async () => {
    const { blockId } = (await create([addRow()], { layout: "tile" })).json();
    expect((await list()).blocks[0].layout).toBe("tile");
    const { revision } = await list();
    await as(token)("PATCH", `/api/pages/${page}/button-blocks`, { blockId, layout: "inline", expectedRevision: revision });
    expect((await list()).blocks[0].layout).toBe("inline");
  });
});

it("keeps the placement of a button on a public page", async () => {
  const app = await makeApp();
  const owner = await setupAdmin(app);
  const ws = (await owner.post("/api/workspaces", { name: "Team" })).json().workspace.id;
  const page = await owner.createPage(ws, "Entry");
  await owner.put(`/api/pages/${page}/content`, { content: { type: "doc", content: [{ type: "buttonBlock", attrs: { id: "b1", config: { label: "Go", layout: "tile", steps: [], form: null } } }] } });
  const { link } = (await owner.put(`/api/pages/${page}/public-link`, {})).json();
  const body = (await new Client(app).get(`/api/public/${link.token}/pages/${page}`)).body;
  expect(body).toContain('"layout":"tile"');
  await app.close();
});
