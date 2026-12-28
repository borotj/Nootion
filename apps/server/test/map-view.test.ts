import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { Client, makeApp, setupAdmin } from "./helpers.js";

let app: FastifyInstance;
let boris: Client;
let space: string;
let host: string;

beforeEach(async () => {
  app = await makeApp();
  boris = await setupAdmin(app);
  space = (await boris.post("/api/workspaces", { name: "Team" })).json().workspace.id;
  host = (await boris.post("/api/pages", { workspaceId: space, parentId: null, title: "Host" })).json().page.id;
});

afterEach(async () => {
  await app.close();
});

const enable = async (enabled = true) => expect((await boris.patch("/api/admin/plugins/map", { enabled })).statusCode).toBe(200);

async function database(coordinates = true) {
  const id = (await boris.post("/api/databases", { workspaceId: space, parentId: null, title: "Places" })).json().database.id as string;
  if (coordinates) expect((await boris.post(`/api/databases/${id}/properties`, { name: "Coordinates", type: "text" })).statusCode).toBe(200);
  return id;
}

const views = async (id: string) => (await boris.get(`/api/databases/${id}`)).json().database.views as { id: string; type: string; config: Record<string, unknown> }[];

describe("map database views", () => {
  it("creates a map view with its own distance and filters", async () => {
    await enable();
    const id = await database();
    const created = await boris.post(`/api/databases/${id}/views`, { name: "Map", type: "map" });
    expect(created.statusCode, created.body).toBe(200);
    const viewId = created.json().view.id;
    const patched = await boris.patch(`/api/databases/${id}/views/${viewId}`, { configPatch: { mapRadius: 20 } });
    expect(patched.statusCode, patched.body).toBe(200);
    expect((await views(id)).find((v) => v.id === viewId)).toMatchObject({ type: "map", config: { mapRadius: 20 } });
    expect((await boris.patch(`/api/databases/${id}/views/${viewId}`, { configPatch: { mapRadius: 7 } })).statusCode).toBe(400);
  });

  it("refuses a map view without the plugin or without coordinates", async () => {
    const id = await database();
    expect((await boris.post(`/api/databases/${id}/views`, { name: "Map", type: "map" })).json().error).toBe("plugin_disabled");
    await enable();
    const bare = await database(false);
    expect((await boris.post(`/api/databases/${bare}/views`, { name: "Map", type: "map" })).statusCode).toBe(400);
    const table = (await views(bare))[0]!;
    expect((await boris.patch(`/api/databases/${bare}/views/${table.id}`, { type: "map" })).statusCode).toBe(400);
  });

  it("keeps an existing map view editable when the plugin is turned off", async () => {
    await enable();
    const id = await database();
    const viewId = (await boris.post(`/api/databases/${id}/views`, { name: "Map", type: "map" })).json().view.id;
    await enable(false);
    expect((await boris.patch(`/api/databases/${id}/views/${viewId}`, { name: "Renamed", type: "map" })).statusCode).toBe(200);
  });

  it("makes a linked view a map without changing the source views", async () => {
    await enable();
    const id = await database();
    const linked = await boris.post(`/api/pages/${host}/linked-database-views`, { databaseId: id, linkId: "places", type: "map" });
    expect(linked.statusCode, linked.body).toBe(200);
    expect((await views(id)).map((v) => v.type)).toEqual(["table"]);
    const bare = await database(false);
    expect((await boris.post(`/api/pages/${host}/linked-database-views`, { databaseId: bare, linkId: "bare", type: "map" })).statusCode).toBe(400);
    expect((await boris.post(`/api/pages/${host}/linked-database-views/tabs`, { databaseId: id, linkId: "places", requestId: "8d1c0f4e-5f0a-4d55-9d8e-2a3a0c2f7b11", name: "Map 2", type: "map" })).statusCode).toBe(200);
  });
});
