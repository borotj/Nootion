import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { Client as McpClient } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { Client, makeApp, setupAdmin } from "./helpers.js";

let app: FastifyInstance;
let boris: Client;
let space: string;
let base: string;
let pageId: string;

beforeEach(async () => {
  app = await makeApp();
  boris = await setupAdmin(app);
  space = (await boris.post("/api/workspaces", { name: "Team" })).json().workspace.id;
  pageId = (await boris.post("/api/pages", { workspaceId: space, parentId: null, title: "Host" })).json().page.id;
  base = await app.listen({ port: 0, host: "127.0.0.1" });
});

afterEach(async () => {
  await app.close();
});

const enable = async (enabled = true) => expect((await boris.patch("/api/admin/plugins/map", { enabled })).statusCode).toBe(200);

async function connect(readOnly = false, workspaceIds = [space]) {
  const token = (await boris.post("/api/tokens", { name: "Agent", workspaceIds, readOnly, expiresInDays: null })).json().token as string;
  const client = new McpClient({ name: "test", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } } }));
  return async (name: string, args: Record<string, unknown> = {}) => {
    const res = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: { text: string }[] };
    const text = res.content[0]!.text;
    // read_page answers its metadata, a blank line, then the Markdown.
    return { error: res.isError ?? false, text, json: () => JSON.parse(text.split("\n\n")[0]!) };
  };
}

type Mcp = Awaited<ReturnType<typeof connect>>;

async function places(mcp: Mcp) {
  const db = await mcp("create_database", { spaceId: space, title: "Places", columns: [{ name: "Spot", type: "place" }] });
  expect(db.error, db.text).toBe(false);
  return JSON.parse(db.text).id as string;
}

const mapBlocks = async (mcp: Mcp) => (await mcp("read_page", { pageId })).json().mapBlocks;

describe("MCP maps", () => {
  it("creates a map view of a database, with its distance", async () => {
    await enable();
    const mcp = await connect();
    const databaseId = await places(mcp);
    const created = await mcp("create_database_view", { databaseId, name: "Map", type: "map", config: { mapRadius: 20 } });
    expect(created.error, created.text).toBe(false);
    expect(JSON.parse(created.text)).toMatchObject({ type: "map", config: { mapRadius: 20 } });
    await enable(false);
    expect((await mcp("create_database_view", { databaseId, name: "Other", type: "map" })).error).toBe(true);
  });

  it("creates a Place column, fills it and puts a map of the database on a page", async () => {
    await enable();
    const mcp = await connect();
    const databaseId = await places(mcp);
    expect((await mcp("add_database_row", { databaseId, title: "Example", values: { Spot: "48.85837, 2.29448" } })).error).toBe(false);
    const added = await mcp("create_database_property", { databaseId, name: "Other spot", type: "place" });
    expect(added.error, added.text).toBe(false);
    expect(JSON.parse(added.text)).toMatchObject({ type: "plugin", config: { plugin: { id: "map", type: "place" } } });
    expect((await boris.get(`/api/plugins/map/places?db=${databaseId}`)).json().places).toHaveLength(1);

    const blockId = randomUUID();
    const created = await mcp("create_map_block", { pageId, blockId, databaseId, radius: 20 });
    expect(created.error, created.text).toBe(false);
    // The same call again adds nothing; the same id for something else is refused.
    expect((await mcp("create_map_block", { pageId, blockId, databaseId, radius: 20 })).error).toBe(false);
    expect((await mcp("create_map_block", { pageId, blockId, databaseId, radius: 5 })).error).toBe(true);
    expect(await mapBlocks(mcp)).toEqual([expect.objectContaining({ blockId, databaseId, radius: 20 })]);
    const content = (await boris.get(`/api/pages/${pageId}/content`)).json().content.content;
    const node = content.find((n: { type: string }) => n.type === "plugin_map__map");
    expect(JSON.parse(node.attrs.data)).toEqual({ databaseId, radius: 20 });
  });

  it("reconfigures a map block, adopts one placed by hand, and removes it", async () => {
    await enable();
    const mcp = await connect();
    const first = await places(mcp);
    const second = await places(mcp);
    await boris.put(`/api/pages/${pageId}/content`, { content: { type: "doc", content: [{ type: "plugin_map__map", attrs: { data: JSON.stringify({ databaseId: first, extra: "kept" }) } }] } });
    const [listed] = await mapBlocks(mcp);
    expect(listed).toMatchObject({ blockId: null, databaseId: first, radius: 50 });
    const revision = (await mcp("read_page", { pageId })).json().contentRevision;
    const blockId = randomUUID();
    const moved = await mcp("update_map_block", { pageId, blockId, path: listed.path, databaseId: second, radius: 0, expectedRevision: revision });
    expect(moved.error, moved.text).toBe(false);
    expect(await mapBlocks(mcp)).toEqual([expect.objectContaining({ blockId, databaseId: second, radius: 0 })]);
    const content = (await boris.get(`/api/pages/${pageId}/content`)).json().content.content;
    expect(JSON.parse(content[0].attrs.data)).toEqual({ databaseId: second, radius: 0, extra: "kept" });
    const after = (await mcp("read_page", { pageId })).json().contentRevision;
    expect((await mcp("update_map_block", { pageId, blockId, radius: 5, expectedRevision: revision })).error).toBe(true);
    expect((await mcp("delete_page_block", { pageId, blockId, expectedRevision: after, confirm: true })).error).toBe(false);
    expect(await mapBlocks(mcp)).toBeUndefined();
  });

  it("does not let a Markdown rewrite drop a map block unless asked", async () => {
    await enable();
    const mcp = await connect();
    const databaseId = await places(mcp);
    expect((await mcp("append_to_page", { pageId, markdown: "# Keep\n\ntext\n\n# Map" })).error).toBe(false);
    expect((await mcp("create_map_block", { pageId, blockId: randomUUID(), databaseId })).error).toBe(false);

    expect((await mcp("replace_page_section", { pageId, heading: "Keep", markdown: "new" })).error).toBe(false);
    const whole = await mcp("replace_page_content", { pageId, markdown: "gone" });
    expect(whole.error).toBe(true);
    expect(whole.text).toContain("removeMapBlocks");
    expect((await mcp("replace_page_section", { pageId, heading: "Map", markdown: "gone" })).error).toBe(true);
    expect(await mapBlocks(mcp)).toHaveLength(1);
    expect((await mcp("replace_page_section", { pageId, heading: "Map", markdown: "gone", removeMapBlocks: true })).error).toBe(false);
    expect(await mapBlocks(mcp)).toBeUndefined();

    expect((await mcp("create_map_block", { pageId, blockId: randomUUID(), databaseId })).error).toBe(false);
    expect((await mcp("replace_page_content", { pageId, markdown: "gone", removeMapBlocks: true })).error).toBe(false);
    expect(await mapBlocks(mcp)).toBeUndefined();
  });

  it("refuses writes without the plugin, the rights or a usable database, and changes nothing", async () => {
    await enable();
    const mcp = await connect();
    const databaseId = await places(mcp);
    const bare = JSON.parse((await mcp("create_database", { spaceId: space, title: "Bare" })).text).id as string;
    const other = (await boris.post("/api/workspaces", { name: "Other" })).json().workspace.id;
    const hidden = (await boris.post("/api/databases", { workspaceId: other, parentId: null, title: "Hidden" })).json().database.id;
    const args = () => ({ pageId, blockId: randomUUID(), databaseId });
    const untouched = async () => expect((await boris.get(`/api/pages/${pageId}/content`)).json().content.content.some((n: { type: string }) => n.type.startsWith("plugin_"))).toBe(false);

    expect((await mcp("create_map_block", { ...args(), databaseId: bare })).error).toBe(true);
    expect((await mcp("create_map_block", { ...args(), databaseId: hidden })).error).toBe(true);
    expect((await (await connect(false, [other]))("create_map_block", args())).error).toBe(true);
    expect((await (await connect(true))("create_map_block", args())).error).toBe(true);
    await boris.patch(`/api/pages/${pageId}`, { locked: true });
    expect((await mcp("create_map_block", args())).error).toBe(true);
    await boris.patch(`/api/pages/${pageId}`, { locked: false });
    await untouched();

    await enable(false);
    expect((await mcp("create_map_block", args())).error).toBe(true);
    await untouched();
    const before = (await boris.get("/api/databases")).json().databases.length;
    expect((await mcp("create_database", { spaceId: space, title: "No", columns: [{ name: "Spot", type: "place" }] })).error).toBe(true);
    expect((await boris.get("/api/databases")).json().databases).toHaveLength(before);
    expect((await mcp("create_database_property", { databaseId: bare, name: "Spot", type: "place" })).error).toBe(true);
  });
});
