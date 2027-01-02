import { beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { Client as McpClient } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { DatabaseData, DatabaseViewInfo } from "@nootion/shared";
import { Client, makeApp, setupAdmin } from "./helpers.js";

// Downstream behaviour around view tabs that show another database (upstream v6.5.0).

let app: FastifyInstance;
let boris: Client;
let ws: string;

beforeEach(async () => {
  app = await makeApp();
  boris = await setupAdmin(app);
  ws = await boris.personalWorkspace();
});

async function database(title: string) {
  const d = (await boris.post("/api/databases", { workspaceId: ws, parentId: null, title })).json().database as DatabaseData;
  return { id: d.id, title: d.properties[0]!.id, first: d.views[0]! };
}

const property = async (databaseId: string, body: Record<string, unknown>) =>
  (await boris.post(`/api/databases/${databaseId}/properties`, body)).json().property as { id: string; config: { options?: { id: string }[] } };

const row = async (databaseId: string, values: Record<string, unknown>) => (await boris.post(`/api/databases/${databaseId}/rows`, { values })).json().row.id as string;

const views = async (databaseId: string) => (await boris.get(`/api/databases/${databaseId}`)).json().database.views as DatabaseViewInfo[];

async function tab(hostId: string, sourceId: string, type = "table") {
  const res = await boris.post(`/api/databases/${hostId}/views`, { name: "Other", type, sourceId });
  expect(res.statusCode, res.body).toBe(200);
  return res.json().view as DatabaseViewInfo;
}

describe("tabs of another database", () => {
  it("keeps unique values when a template is applied to rows", async () => {
    const items = await database("Items");
    const code = await property(items.id, { name: "Code", type: "text", config: {} });
    expect((await boris.put(`/api/databases/${items.id}/unique-constraints`, { constraints: [{ propertyIds: [code.id] }] })).statusCode).toBe(200);
    const template = (await boris.post(`/api/databases/${items.id}/templates`, { title: "Starter" })).json();
    const templateId = (template.row?.id ?? template.template?.id ?? template.id) as string;
    expect((await boris.patch(`/api/databases/${items.id}/rows/${templateId}`, { values: { [code.id]: "A1" } })).statusCode).toBe(200);
    const rowIds = [await row(items.id, { [items.title]: "one" }), await row(items.id, { [items.title]: "two" })];
    const res = await boris.post(`/api/databases/${items.id}/rows/apply-template`, { templateId, rowIds });
    expect(res.json()).toEqual({ applied: 1, skipped: 1 });
    const again = await boris.post(`/api/databases/${items.id}/rows/apply-template`, { templateId, rowIds: [rowIds[1]] });
    expect(again.statusCode, again.body).toBe(409);
  });

  it("serves row bodies and follows merged options, and takes no filter on specific rows", async () => {
    const host = await database("Host");
    const source = await database("Source");
    const kind = await property(source.id, { name: "Kind", type: "select", config: { options: [{ id: "a", name: "A", color: "gray" }, { id: "b", name: "B", color: "gray" }] } });
    const linked = await property(source.id, { name: "Linked", type: "relation", config: { databaseId: host.id } });
    const first = await row(source.id, { [source.title]: "one" });
    const view = await tab(host.id, source.id, "list");
    const url = `/api/databases/${host.id}/views/${view.id}`;
    const filters = [{ propertyId: kind.id, operator: "is", value: "a" }];
    expect((await boris.patch(url, { config: { filters, bodyPreview: "excerpt" } })).statusCode).toBe(200);
    const bodies = await boris.get(`/api/databases/${source.id}/views/${view.id}/bodies?rows=${first}`);
    expect(bodies.statusCode, bodies.body).toBe(200);

    const merged = await boris.post(`/api/databases/${source.id}/properties/${kind.id}/merge-options`, { from: ["a"], into: "b" });
    expect(merged.statusCode, merged.body).toBe(200);
    expect((await views(host.id)).find((v) => v.id === view.id)!.config.filters).toEqual([{ propertyId: kind.id, operator: "is", value: "b" }]);

    const target = await row(host.id, { [host.title]: "target" });
    const identity = await boris.patch(url, { config: { filters: [{ propertyId: linked.id, operator: "contains_id", value: target }] } });
    expect(identity.statusCode, identity.body).toBe(400);
    expect(identity.json().error).toBe("view_source");
  });

  it("are not offered to agents, which can still reorder the other views", async () => {
    const host = await database("Host");
    const source = await database("Source");
    const other = await tab(host.id, source.id);
    const board = (await boris.post(`/api/databases/${host.id}/views`, { name: "Second", type: "list" })).json().view as DatabaseViewInfo;
    const base = await app.listen({ port: 0, host: "127.0.0.1" });
    const token = (await boris.post("/api/tokens", { name: "Agent", workspaceIds: [ws], readOnly: false, expiresInDays: null })).json().token as string;
    const client = new McpClient({ name: "test", version: "1.0.0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } } }));
    const call = async (name: string, args: Record<string, unknown>) => (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: { text: string }[] };
    const listed = await call("list_database_views", { databaseId: host.id });
    expect(listed.content[0]!.text).not.toContain(other.id);
    const ordered = await call("reorder_database_views", { databaseId: host.id, viewIds: [board.id, host.first.id] });
    expect(ordered.isError ?? false, ordered.content[0]!.text).toBe(false);
    expect((await views(host.id)).map((v) => v.id)).toEqual([board.id, host.first.id, other.id]);
    await client.close();
  });
});
