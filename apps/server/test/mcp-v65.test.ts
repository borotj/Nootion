import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { Client as McpClient } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { DatabaseData, DatabaseViewInfo } from "@nootion/shared";
import { Client, makeApp, setupAdmin } from "./helpers.js";

// The MCP tools for what upstream v6.5.0 added: comments, row templates on existing rows, tabs of another database.

let app: FastifyInstance;
let base: string;
let boris: Client;
let team: string;
let personal: string;
const clients: McpClient[] = [];

beforeEach(async () => {
  app = await makeApp();
  base = await app.listen({ port: 0, host: "127.0.0.1" });
  boris = await setupAdmin(app);
  personal = await boris.personalWorkspace();
  team = (await boris.post("/api/workspaces", { name: "Team" })).json().workspace.id;
});

afterEach(async () => {
  for (const client of clients.splice(0)) await client.close();
  await app.close();
});

async function agent(readOnly = false, workspaces = [team]) {
  const token = (await boris.post("/api/tokens", { name: "Agent", workspaceIds: workspaces, readOnly, expiresInDays: null })).json().token as string;
  const client = new McpClient({ name: "test", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } } }));
  clients.push(client);
  const raw = async (name: string, args: Record<string, unknown>) => (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: { text: string }[] };
  return {
    names: async () => (await client.listTools()).tools.map((t) => t.name),
    call: async (name: string, args: Record<string, unknown>) => {
      const res = await raw(name, args);
      expect(res.isError ?? false, res.content[0]!.text).toBe(false);
      return JSON.parse(res.content[0]!.text);
    },
    refused: async (name: string, args: Record<string, unknown>) => {
      const res = await raw(name, args);
      expect(res.isError, res.content[0]!.text).toBe(true);
      return res.content[0]!.text;
    },
  };
}

async function database(workspaceId: string, title: string) {
  const d = (await boris.post("/api/databases", { workspaceId, parentId: null, title })).json().database as DatabaseData;
  const column = async (name: string, type: string, config: object = {}) => (await boris.post(`/api/databases/${d.id}/properties`, { name, type, config })).json().property.id as string;
  const row = async (values: Record<string, unknown>) => (await boris.post(`/api/databases/${d.id}/rows`, { values })).json().row.id as string;
  return { id: d.id, title: d.properties[0]!.id, first: d.views[0]!, column, row };
}

const views = async (databaseId: string) => (await boris.get(`/api/databases/${databaseId}`)).json().database.views as DatabaseViewInfo[];

describe("comments", () => {
  it("are read, written under the agent's name and resolved", async () => {
    const page = await boris.createPage(team, "Draft");
    const mine = await agent();
    const made = await mine.call("add_comment", { pageId: page, text: "Please check the dates" });
    await mine.call("add_comment", { threadId: made.threadId, text: "Done" });
    const read = await mine.call("list_comments", { pageId: page });
    expect(read).toMatchObject({ open: 1, resolved: 0, threads: [{ id: made.threadId, comments: [{ agent: "Agent", text: "Please check the dates" }, { agent: "Agent", text: "Done" }] }] });
    expect(await mine.call("resolve_comment", { threadId: made.threadId })).toMatchObject({ resolved: true });
    expect((await mine.call("list_comments", { pageId: page })).threads).toEqual([]);
    expect((await mine.call("list_comments", { pageId: page, includeResolved: true })).threads[0].resolved.agent).toBe("Agent");
    expect(await mine.call("resolve_comment", { threadId: made.threadId, resolved: false })).toMatchObject({ resolved: false });
    await mine.refused("add_comment", { text: "Nowhere" });
    await mine.refused("add_comment", { pageId: page, threadId: made.threadId, text: "Both" });
  });

  it("stay within the token's spaces and rights", async () => {
    const elsewhere = await boris.createPage(personal, "Private");
    const thread = (await boris.post(`/api/pages/${elsewhere}/comments`, { body: "Mine" })).json().thread.id as string;
    const mine = await agent();
    await mine.refused("list_comments", { pageId: elsewhere });
    await mine.refused("add_comment", { pageId: elsewhere, text: "Hello" });
    await mine.refused("add_comment", { threadId: thread, text: "Hello" });
    await mine.refused("resolve_comment", { threadId: thread });
    const page = await boris.createPage(team, "Draft");
    const reader = await agent(true);
    expect(await reader.call("list_comments", { pageId: page })).toMatchObject({ open: 0 });
    expect(await reader.names()).not.toContain("add_comment");
    expect(await reader.names()).not.toContain("resolve_comment");
    expect((await boris.get(`/api/pages/${elsewhere}/comments`)).json().threads[0].comments).toHaveLength(1);
  });
});

describe("apply_row_template", () => {
  it("fills empty cells of rows, and gives buttons only the steps a token may write", async () => {
    const tasks = await database(team, "Tasks");
    const note = await tasks.column("Note", "text");
    const template = (await boris.post(`/api/databases/${tasks.id}/templates`, { title: "Model" })).json().template.id as string;
    expect((await boris.patch(`/api/databases/${tasks.id}/rows/${template}`, { values: { [note]: "from the template" } })).statusCode).toBe(200);
    const button = { label: "Send", color: "default", layout: "line", form: null, steps: [{ type: "webhook", url: "https://example.org/hook" }] };
    expect((await boris.put(`/api/pages/${template}/content`, { content: { type: "doc", content: [{ type: "buttonBlock", attrs: { id: "b1", config: button } }] } })).statusCode).toBe(200);
    const empty = await tasks.row({ [tasks.title]: "empty" });
    const filled = await tasks.row({ [tasks.title]: "filled", [note]: "kept" });

    const mine = await agent();
    expect(await mine.call("apply_row_template", { databaseId: tasks.id, templateId: template, rowIds: [empty, filled] })).toEqual({ applied: 2, skipped: 0 });
    const rows = (await boris.post(`/api/databases/${tasks.id}/query`, {})).json().rows as { id: string; values: Record<string, unknown> }[];
    expect(rows.find((r) => r.id === empty)!.values[note]).toBe("from the template");
    expect(rows.find((r) => r.id === filled)!.values[note]).toBe("kept");
    const content = JSON.stringify((await boris.get(`/api/pages/${empty}/content`)).json().content);
    expect(content).not.toContain("example.org/hook");

    const other = await database(personal, "Private");
    const row = await other.row({ [other.title]: "x" });
    const theirs = (await boris.post(`/api/databases/${other.id}/templates`, { title: "Theirs" })).json().template.id as string;
    await mine.refused("apply_row_template", { databaseId: other.id, templateId: theirs, rowIds: [row] });
    await mine.refused("apply_row_template", { databaseId: tasks.id, templateId: theirs, rowIds: [empty] });
    await mine.refused("apply_row_template", { databaseId: tasks.id, templateId: template, rowIds: [row] });
    expect(await (await agent(true)).names()).not.toContain("apply_row_template");
  });
});

describe("apply_row_template with a token", () => {
  it("copies neither a synced block nor a relation the token can't read, and keeps its version", async () => {
    const tasks = await database(team, "Tasks");
    const hidden = await database(personal, "Private");
    const secret = await hidden.row({ [hidden.title]: "secret" });
    const link = await tasks.column("Link", "relation", { databaseId: hidden.id });
    const home = await boris.createPage(personal, "Home");
    const synced = (await boris.post(`/api/pages/${home}/synced-blocks`, {})).json().id as string;
    const template = (await boris.post(`/api/databases/${tasks.id}/templates`, { title: "Model" })).json().template.id as string;
    expect((await boris.patch(`/api/databases/${tasks.id}/rows/${template}`, { values: { [link]: [secret] } })).statusCode).toBe(200);
    const content = { type: "doc", content: [{ type: "syncedBlock", attrs: { sourceId: synced } }, { type: "paragraph", content: [{ type: "text", text: "Steps" }] }] };
    expect((await boris.put(`/api/pages/${template}/content`, { content })).statusCode).toBe(200);
    const row = await tasks.row({ [tasks.title]: "one" });

    const mine = await agent();
    expect(await mine.call("apply_row_template", { databaseId: tasks.id, templateId: template, rowIds: [row] })).toEqual({ applied: 1, skipped: 0 });
    const written = JSON.stringify((await boris.get(`/api/pages/${row}/content`)).json().content);
    expect(written).toContain("Steps");
    expect(written).not.toContain(synced);
    const values = (await boris.get(`/api/databases/${tasks.id}/rows/${row}`)).json().row.values as Record<string, unknown>;
    expect(values[link] ?? []).toEqual([]);
    expect((await mine.call("list_page_versions", { pageId: row })).versions.some((v: { agent?: string | null }) => v.agent === "Agent")).toBe(true);

    expect((await boris.patch(`/api/pages/${row}`, { locked: true })).statusCode).toBe(200);
    await mine.refused("apply_row_template", { databaseId: tasks.id, templateId: template, rowIds: [row] });
    // A person's copy keeps both.
    const theirs = await tasks.row({ [tasks.title]: "two" });
    expect((await boris.post(`/api/databases/${tasks.id}/rows/apply-template`, { templateId: template, rowIds: [theirs] })).statusCode).toBe(200);
    expect(JSON.stringify((await boris.get(`/api/pages/${theirs}/content`)).json().content)).toContain(synced);
  });
});

describe("tabs of another database", () => {
  it("stay out of other tools, follow the source's rights and go last when hidden", async () => {
    const host = await database(team, "Host");
    const source = await database(team, "Source");
    const mine = await agent();
    const tab = await mine.call("create_database_view", { databaseId: host.id, name: "Others", sourceDatabaseId: source.id });
    await mine.call("reorder_database_views", { databaseId: host.id, viewIds: [tab.id, host.first.id] });
    expect((await mine.call("get_database", { databaseId: host.id })).views.map((v: { id: string }) => v.id)).toEqual([host.first.id]);

    expect((await boris.delete(`/api/pages/${source.id}`)).statusCode).toBe(200);
    const second = await mine.call("create_database_view", { databaseId: host.id, name: "Second" });
    await mine.call("reorder_database_views", { databaseId: host.id, viewIds: [second.id, host.first.id] });
    expect((await boris.post(`/api/pages/${source.id}/restore`, {})).statusCode).toBe(200);
    expect((await views(host.id)).map((v) => v.id)).toEqual([second.id, host.first.id, tab.id]);

    // The source leaves the token's spaces: its tab is no longer there for the token.
    expect((await boris.post(`/api/pages/${source.id}/move`, { parentId: null, workspaceId: personal })).statusCode).toBe(200);
    expect((await mine.call("list_database_views", { databaseId: host.id })).map((v: { id: string }) => v.id)).toEqual([second.id, host.first.id]);
    await mine.refused("update_database_view", { databaseId: host.id, viewId: tab.id, name: "Renamed" });
    await mine.refused("delete_database_view", { databaseId: host.id, viewId: tab.id });
  });

  it("are made, read, set up, ordered and deleted with the view tools", async () => {
    const host = await database(team, "Host");
    const source = await database(team, "Source");
    const kind = await source.column("Kind", "text");
    const mine = await agent();

    const tab = await mine.call("create_database_view", { databaseId: host.id, name: "Others", type: "list", sourceDatabaseId: source.id, config: { sorts: [{ propertyId: kind, direction: "asc" }] } });
    expect(tab).toMatchObject({ name: "Others", source: { id: source.id }, config: { sorts: [{ propertyId: kind, direction: "asc" }] } });
    const listed = await mine.call("list_database_views", { databaseId: host.id });
    expect(listed.map((v: { id: string }) => v.id)).toEqual([host.first.id, tab.id]);
    expect(listed[1].source.id).toBe(source.id);

    await mine.call("update_database_view", { databaseId: host.id, viewId: tab.id, config: { filters: [{ propertyId: kind, operator: "contains", value: "a" }] } });
    expect((await views(host.id))[1]!.config.filters).toHaveLength(1);
    // A column of the host database means nothing on this tab.
    await mine.refused("update_database_view", { databaseId: host.id, viewId: tab.id, config: { sorts: [{ propertyId: host.title, direction: "asc" }] } });

    await mine.call("reorder_database_views", { databaseId: host.id, viewIds: [tab.id, host.first.id] });
    expect((await views(host.id)).map((v) => v.id)).toEqual([tab.id, host.first.id]);

    await mine.refused("delete_database_view", { databaseId: host.id, viewId: host.first.id });
    await mine.call("delete_database_view", { databaseId: host.id, viewId: tab.id });
    expect((await views(host.id)).map((v) => v.id)).toEqual([host.first.id]);
  });

  it("stay within the token's spaces and leave nothing behind when refused", async () => {
    const host = await database(team, "Host");
    const source = await database(team, "Source");
    const linked = await source.column("Linked", "relation", { databaseId: host.id });
    const target = await host.row({ [host.title]: "target" });
    const hidden = await database(personal, "Private");
    const mine = await agent();
    await mine.refused("create_database_view", { databaseId: host.id, name: "Hidden", sourceDatabaseId: hidden.id });
    await mine.refused("create_database_view", { databaseId: host.id, name: "Rows", sourceDatabaseId: source.id, config: { filters: [{ propertyId: linked, operator: "contains_id", value: target }] } });
    expect(await views(host.id)).toHaveLength(1);
  });
});
