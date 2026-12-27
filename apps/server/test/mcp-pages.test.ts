import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { Client as McpClient } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readContent, writeContent } from "../src/collab.js";
import { listActivity } from "../src/api-tokens.js";
import { pages, syncLinks } from "../src/db/schema.js";
import { Client, inviteUser, makeApp, setupAdmin } from "./helpers.js";

let app: FastifyInstance;
let owner: Client;
let inside: string;
let other: string;
let base: string;

beforeEach(async () => {
  app = await makeApp();
  owner = await setupAdmin(app);
  inside = (await owner.post("/api/workspaces", { name: "Inside" })).json().workspace.id;
  other = (await owner.post("/api/workspaces", { name: "Other" })).json().workspace.id;
  base = await app.listen({ port: 0, host: "127.0.0.1" });
});
afterEach(async () => {
  await app.close();
});

async function connect(workspaceIds: string[], readOnly = false, who = owner) {
  const token = (await who.post("/api/tokens", { name: "Agent", workspaceIds, readOnly, expiresInDays: null })).json().token as string;
  const client = new McpClient({ name: "test", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } } }));
  return client;
}
const call = async (client: McpClient, name: string, args: Record<string, unknown> = {}) => {
  const res = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: { text: string }[] };
  return { error: res.isError ?? false, text: res.content[0]!.text, json: () => JSON.parse(res.content[0]!.text) };
};
const ok = async (client: McpClient, name: string, args: Record<string, unknown> = {}) => {
  const res = await call(client, name, args);
  expect(res.error, res.text).toBe(false);
  return res.json();
};
const row = (id: string) => app.db.select().from(pages).where(eq(pages.id, id)).get()!;
const actions = async () => listActivity(app.db, await owner.id()).map((a) => a.action);
const database = async (title: string, spaceId = inside, parentId: string | null = null) =>
  (await owner.post("/api/databases", { workspaceId: spaceId, parentId, title })).json().database as { id: string; properties: { id: string; type: string }[]; views: { id: string }[] };

describe("duplicate_page", () => {
  it("copies a page with its subpages, database and file, and logs it", async () => {
    const client = await connect([inside]);
    const page = await owner.createPage(inside, "Source");
    await owner.createPage(inside, "Child", page);
    const db = await database("Table", inside, page);
    await ok(client, "upload_attachment", { pageId: page, filename: "note.txt", data: Buffer.from("hello").toString("base64"), mimeType: "text/plain" });
    const code = await ok(client, "create_database_property", { databaseId: db.id, name: "Code", type: "text" });
    await ok(client, "set_database_unique_constraints", { databaseId: db.id, constraints: [{ propertyIds: [code.id] }] });
    await ok(client, "create_database_automation", { databaseId: db.id, name: "Auto", trigger: { type: "row_added" }, steps: [{ type: "add_row", databaseId: db.id, values: {} }] });
    await owner.put(`/api/databases/${db.id}/form`, { enabled: true });

    const copy = await ok(client, "duplicate_page", { pageId: page });
    expect(copy.id).not.toBe(page);
    expect(copy.title).toContain("Source");
    const listed = (await ok(client, "list_pages", { spaceId: inside })) as { id: string; parentId: string | null; title: string }[];
    const below = listed.filter((p) => p.parentId === copy.id);
    expect(below.map((p) => p.title).sort()).toEqual(["Child", "Table"]);
    expect((await owner.get(`/api/pages/${copy.id}/attachments`)).json().attachments).toHaveLength(1);
    const copied = below.find((p) => p.title === "Table")!.id;
    expect((await ok(client, "list_database_automations", { databaseId: copied })).automations).toHaveLength(0);
    expect((await ok(client, "get_database_schema", { databaseId: copied })).uniqueConstraints ?? []).toHaveLength(0);
    expect((await owner.get(`/api/databases/${copied}/form`)).json().form?.enabled ?? false).toBe(false);
    expect(await actions()).toContain("page.create");
    expect(listActivity(app.db, await owner.id()).find((a) => a.action === "page.create")!.pageId).toBe(copy.id);
  });

  it("is refused to read-only tokens and outside the token's spaces", async () => {
    const page = await owner.createPage(inside, "Source");
    const reader = await connect([inside], true);
    expect((await reader.listTools()).tools.map((t) => t.name)).not.toContain("duplicate_page");
    const outsider = await connect([other]);
    expect((await call(outsider, "duplicate_page", { pageId: page })).error).toBe(true);
    expect(app.db.select().from(pages).where(eq(pages.workspaceId, inside)).all().filter((p) => p.title.includes("Source"))).toHaveLength(1);
  });

  it("leaves out of a copied button the steps the token may not write", async () => {
    const away = await database("Away", other);
    const near = await database("Near");
    const step = (databaseId: string) => ({ type: "add_row", databaseId, values: {} });
    const page = await owner.createPage(inside, "Buttons");
    const config = { label: "Go", color: "default", form: null, steps: [step(near.id), step(away.id), { type: "webhook", url: "https://example.org/hook" }] };
    await writeContent(app.collab, app.db, page, { type: "doc", content: [{ type: "buttonBlock", attrs: { id: "b1", config } }] });
    await owner.post(`/api/databases/${near.id}/properties`, { name: "Run", type: "button", config: { button: config } });
    await owner.post(`/api/pages/${near.id}/move`, { parentId: page });
    const client = await connect([inside]);
    const copy = await ok(client, "duplicate_page", { pageId: page });
    const button = readContent(app.collab, app.db, copy.id).content!.find((n) => n.type === "buttonBlock")!;
    expect((button.attrs!.config as { steps: unknown[] }).steps).toHaveLength(1);
    const table = app.db.select().from(pages).where(eq(pages.parentId, copy.id)).all().find((p) => p.kind === "database")!;
    const column = (await owner.get(`/api/databases/${table.id}`)).json().database.properties.find((p: { type: string }) => p.type === "button");
    expect(column.config.button.steps).toHaveLength(1);
    // The source is untouched, and a copy made by a person keeps every step.
    const kept = (await owner.post(`/api/pages/${page}/duplicate`)).json().page.id;
    expect((readContent(app.collab, app.db, kept).content![0]!.attrs!.config as { steps: unknown[] }).steps).toHaveLength(3);
  });
});

describe("move_page to another space", () => {
  it("needs confirm, moves the subtree to a chosen position and logs it", async () => {
    const client = await connect([inside, other]);
    const page = await owner.createPage(inside, "Moving");
    const child = await owner.createPage(inside, "Child", page);
    await owner.createPage(other, "First");
    const refused = await call(client, "move_page", { pageId: page, parentId: null, workspaceId: other });
    expect(refused.error).toBe(true);
    expect(refused.text).toContain("confirm");
    expect(row(page).workspaceId).toBe(inside);
    expect(await ok(client, "move_page", { pageId: page, parentId: null, workspaceId: other, index: 0, confirm: true })).toEqual({ ok: true, moved: 2 });
    expect(row(child).workspaceId).toBe(other);
    const roots = ((await ok(client, "list_pages", { spaceId: other })) as { title: string; parentId: string | null }[]).filter((p) => !p.parentId).map((p) => p.title);
    expect(roots.indexOf("Moving")).toBe(0);
    expect(await actions()).toContain("page.move");
    // Under a page of the destination, then reordered where it is.
    const host = await owner.createPage(inside, "Host");
    await owner.createPage(inside, "Sibling", host);
    await ok(client, "move_page", { pageId: page, parentId: host, workspaceId: inside, confirm: true });
    expect(await ok(client, "move_page", { pageId: page, parentId: host, index: 0 })).toEqual({ ok: true, moved: 0 });
    expect(row(page).position).toBeLessThan(app.db.select().from(pages).where(eq(pages.parentId, host)).all().find((p) => p.title === "Sibling")!.position);
  });

  it("is refused without both spaces, without the organising role, and from a synced space", async () => {
    const page = await owner.createPage(inside, "Moving");
    const args = { pageId: page, parentId: null, workspaceId: other, confirm: true };
    expect((await call(await connect([inside]), "move_page", args)).error).toBe(true);
    expect((await call(await connect([other]), "move_page", args)).error).toBe(true);
    const guest = await inviteUser(app, owner, { name: "Lea", email: "lea@example.org", password: "motdepasse-lea" });
    await owner.put(`/api/pages/${page}/shares`, { userId: await guest.id(), role: "full" });
    expect((await owner.put(`/api/workspaces/${inside}/members`, { userId: await guest.id(), role: "viewer" })).statusCode).toBe(200);
    const own = (await guest.post("/api/workspaces", { name: "Mine" })).json().workspace.id;
    expect((await call(await connect([inside, own], false, guest), "move_page", { ...args, workspaceId: own })).error).toBe(true);
    app.db.insert(syncLinks).values({ workspaceId: inside, serverUrl: "https://example.org", clientId: "c", accessToken: "a", refreshToken: "r", accessExpiresAt: new Date(), peerId: "p" } as typeof syncLinks.$inferInsert).run();
    expect((await call(await connect([inside, other]), "move_page", args)).error).toBe(true);
    expect(row(page).workspaceId).toBe(inside);
  });
});

describe("page settings, trash, rows and templates", () => {
  it("changes page settings and asks confirm to unlock", async () => {
    const client = await connect([inside]);
    const page = await owner.createPage(inside, "Settings");
    const db = await database("Table");
    await ok(client, "update_page", { pageId: page, fullWidth: true, template: true, locked: true });
    expect(row(page)).toMatchObject({ fullWidth: true, template: true, locked: true });
    expect((await call(client, "update_page", { pageId: page, locked: false })).error).toBe(true);
    expect(row(page).locked).toBe(true);
    expect((await call(client, "update_page", { pageId: page, title: "No" })).error).toBe(true);
    await ok(client, "update_page", { pageId: page, locked: false, confirm: true });
    expect(row(page).locked).toBe(false);
    await ok(client, "update_page", { pageId: db.id, description: "What this is" });
    expect((await ok(client, "get_database", { databaseId: db.id })).description).toBe("What this is");
  });

  it("lists the trash and restores from it, within the token's spaces", async () => {
    const client = await connect([inside]);
    const page = await owner.createPage(inside, "Gone");
    await ok(client, "trash_page", { pageId: page });
    expect((await ok(client, "list_trash", { spaceId: inside })).map((p: { id: string }) => p.id)).toEqual([page]);
    const reader = await connect([inside], true);
    const offered = (await reader.listTools()).tools.map((t) => t.name);
    expect(offered).not.toContain("list_trash");
    expect(offered).not.toContain("restore_from_trash");
    const outsider = await connect([other]);
    expect((await call(outsider, "list_trash", { spaceId: inside })).error).toBe(true);
    expect((await call(outsider, "restore_from_trash", { pageId: page })).error).toBe(true);
    await ok(client, "restore_from_trash", { pageId: page });
    expect(row(page).deletedAt).toBeNull();
    expect(await actions()).toContain("page.restore");
  });

  it("duplicates and reorders rows", async () => {
    const client = await connect([inside]);
    const db = await database("Table");
    const a = (await ok(client, "add_database_row", { databaseId: db.id, values: { [db.properties[0]!.id]: "A" } })).id as string;
    const b = (await ok(client, "add_database_row", { databaseId: db.id, values: { [db.properties[0]!.id]: "B" } })).id as string;
    const copy = (await ok(client, "duplicate_database_row", { databaseId: db.id, rowId: a })).id as string;
    expect(row(copy).title).toBe("A");
    await ok(client, "move_database_row", { databaseId: db.id, rowId: b, afterRowId: null });
    const order = (await ok(client, "query_database", { databaseId: db.id })).rows.map((r: { id: string }) => r.id);
    expect(order).toEqual([b, a, copy]);
    expect(listActivity(app.db, await owner.id()).map((x) => `${x.action} ${x.pageId}`)).toEqual(expect.arrayContaining([`row.create ${copy}`, `row.update ${b}`]));
    const outsider = await connect([other]);
    expect((await call(outsider, "duplicate_database_row", { databaseId: db.id, rowId: a })).error).toBe(true);
    expect((await call(outsider, "move_database_row", { databaseId: db.id, rowId: a, afterRowId: null })).error).toBe(true);
  });

  it("does not let a row copy write into a related database outside the token", async () => {
    const db = await database("Table");
    const away = await database("Away", other);
    const relation = (await owner.post(`/api/databases/${db.id}/properties`, { name: "Link", type: "relation", config: { databaseId: away.id }, twoWay: true })).json().property;
    const target = (await owner.post(`/api/databases/${away.id}/rows`, { title: "T" })).json().row.id;
    const source = (await owner.post(`/api/databases/${db.id}/rows`, { title: "S", values: { [relation.id]: [target] } })).json().row.id;
    const before = JSON.stringify(row(target).props);
    const res = await call(await connect([inside]), "duplicate_database_row", { databaseId: db.id, rowId: source });
    expect(res.error).toBe(true);
    expect(JSON.stringify(row(target).props)).toBe(before);
    expect(app.db.select().from(pages).where(eq(pages.parentId, db.id)).all()).toHaveLength(1);
  });

  it("creates, lists and sets row templates", async () => {
    const client = await connect([inside]);
    const db = await database("Table");
    const made = await ok(client, "create_row_template", { databaseId: db.id, title: "Model" });
    await ok(client, "append_to_page", { pageId: made.id, markdown: "Template body" });
    await ok(client, "set_default_row_template", { databaseId: db.id, templateId: made.id });
    const reader = await connect([inside], true);
    expect(await ok(reader, "list_row_templates", { databaseId: db.id })).toEqual({ defaultTemplateId: made.id, templates: [expect.objectContaining({ id: made.id, title: "Model" })] });
    const added = await ok(client, "add_database_row", { databaseId: db.id, values: {} });
    expect((await call(client, "read_page", { pageId: added.id })).text).toContain("Template body");
    await ok(client, "set_default_row_template", { databaseId: db.id, templateId: null });
    expect((await ok(client, "list_row_templates", { databaseId: db.id })).defaultTemplateId).toBeNull();
    expect(listActivity(app.db, await owner.id()).map((x) => `${x.action} ${x.pageId}`)).toContain(`row.create ${made.id}`);
    const outsider = await connect([other]);
    expect((await call(outsider, "list_row_templates", { databaseId: db.id })).error).toBe(true);
    expect((await call(outsider, "create_row_template", { databaseId: db.id })).error).toBe(true);
  });

  it("orders properties and views", async () => {
    const client = await connect([inside]);
    const db = await database("Table");
    await ok(client, "create_database_view", { databaseId: db.id, name: "Second" });
    const before = (await owner.get(`/api/databases/${db.id}`)).json().database;
    const propertyIds = before.properties.map((p: { id: string }) => p.id).reverse();
    const viewIds = before.views.map((v: { id: string }) => v.id).reverse();
    await ok(client, "reorder_database_properties", { databaseId: db.id, propertyIds });
    await ok(client, "reorder_database_views", { databaseId: db.id, viewIds });
    const after = (await owner.get(`/api/databases/${db.id}`)).json().database;
    expect(after.properties.map((p: { id: string }) => p.id)).toEqual(propertyIds);
    expect(after.views.map((v: { id: string }) => v.id)).toEqual(viewIds);
    expect((await call(client, "reorder_database_views", { databaseId: db.id, viewIds: viewIds.slice(1) })).error).toBe(true);
    expect((await call(await connect([other]), "reorder_database_properties", { databaseId: db.id, propertyIds })).error).toBe(true);
  });
});
