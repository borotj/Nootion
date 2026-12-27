import { afterEach, beforeEach, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { Client, makeApp, setupAdmin } from "./helpers.js";

let app: FastifyInstance;
let owner: Client;
let database: string;
let column: string;
let page: string;
let ws: string;
beforeEach(async () => {
  app = await makeApp(undefined, { MAX_UPLOAD_MB: "1" });
  owner = await setupAdmin(app);
  ws = (await owner.post("/api/workspaces", { name: "Team" })).json().workspace.id;
  database = (await owner.post("/api/databases", { workspaceId: ws, parentId: null, title: "Papers" })).json().database.id;
  column = (await owner.post(`/api/databases/${database}/properties`, { name: "Files", type: "file", config: {} })).json().property.id;
  page = await owner.createPage(ws, "Entry");
});
afterEach(async () => { await app.close(); });

const field = { id: "doc", label: "Doc", type: "file", required: true };
const body = (values: object) => ({ label: "Add", form: { fields: [field] }, steps: [{ type: "add_row", databaseId: database, values }] });
const create = (values: object) => owner.post(`/api/pages/${page}/button-blocks`, body(values));
const rows = async () => (await owner.post(`/api/databases/${database}/query`, {})).json().rows;

/** Sends the form as a browser does: the answers, then each file under its field's id. */
async function send(blockId: string, files: [string, string, string][]) {
  const data = new FormData();
  data.append("input", JSON.stringify({ now: "2026-01-02T03:04", source: { kind: "block", pageId: page, blockId }, form: {} }));
  for (const [id, name, content] of files) data.append(id, new Blob([content], { type: "text/plain" }), name);
  const encoded = new Response(data);
  return owner.request("POST", "/api/buttons/run", Buffer.from(await encoded.arrayBuffer()), { "content-type": encoded.headers.get("content-type")! });
}

it("writes the picked files to the row the button adds", async () => {
  expect((await create({})).statusCode, "a file field needs a files column").toBe(400);
  const { blockId } = (await create({ [column]: "{{form.Doc}}" })).json();

  expect((await send(blockId, [])).statusCode).toBe(400);
  expect((await send(blockId, [["doc", "big.txt", "x".repeat(2 * 1024 * 1024)]])).statusCode).toBe(413);
  expect((await send(blockId, [["other", "a.txt", "a"]])).statusCode).toBe(400);
  expect((await send(blockId, Array.from({ length: 6 }, (_, i) => ["doc", `${i}.txt`, "a"] as [string, string, string]))).statusCode).toBe(400);
  expect(await rows()).toHaveLength(0);

  const sent = await send(blockId, [["doc", "a.txt", "alpha"], ["doc", "b.txt", "beta"]]);
  expect(sent.statusCode, sent.body).toBe(200);
  const [row] = await rows();
  expect(row.values[column].map((f: { name: string }) => f.name)).toEqual(["a.txt", "b.txt"]);
  expect((await owner.get(`/api/attachments/${row.values[column][0].id}`)).body).toBe("alpha");
});

it("is not offered through a public link", async () => {
  const { blockId } = (await create({ [column]: "{{form.Doc}}" })).json();
  expect((await owner.put("/api/buttons/public-link", { pageId: page, blockId })).statusCode).toBe(400);
});
