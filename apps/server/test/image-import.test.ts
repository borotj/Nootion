import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { Client as McpClient } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { importedAttachmentId, hostAllowed } from "../src/image-import.js";
import { Client, inviteUser, makeApp, setupAdmin } from "./helpers.js";

const PNG = Buffer.from("89504e470d0a1a0a0000000d4948445200000001000000010806000000", "hex");
// The start of an AVIF file: an `ftyp` box with the `avif` brand.
const AVIF = Buffer.concat([Buffer.from("0000001c667479706176696600000000", "hex"), Buffer.from("avifmif1miaf")]);
const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

/** A stand-in image host: counts requests, serves PNGs, a text file, an oversized file and redirects. */
async function imageHost() {
  const hits: string[] = [];
  let origin = "";
  const server = http.createServer((req, res) => {
    const p = new URL(req.url ?? "/", "http://x").pathname;
    hits.push(p);
    if (p.startsWith("/img/")) { res.writeHead(200, { "content-type": "image/png" }); return res.end(PNG); }
    if (p === "/pic.avif") { res.writeHead(200, { "content-type": "image/avif" }); return res.end(AVIF); }
    if (p === "/text.png") { res.writeHead(200, { "content-type": "image/png" }); return res.end("<html>no</html>"); }
    if (p === "/big.png") { res.writeHead(200, { "content-type": "image/png" }); return res.end(Buffer.concat([PNG, Buffer.alloc(1024 * 1024)])); }
    if (p === "/hop.png") { res.writeHead(302, { location: `${origin.replace("127.0.0.1", "localhost")}/img/redirected.png` }); return res.end(); }
    res.writeHead(404); res.end();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  cleanups.push(() => new Promise((r) => server.close(() => r())));
  return { origin, hits };
}

async function fixture(allowLocal = true) {
  const host = await imageHost();
  const app = await makeApp(undefined, { MAX_UPLOAD_MB: "1" }, allowLocal ? { coverEndpoints: {} } : {});
  cleanups.push(() => app.close());
  const admin = await setupAdmin(app);
  const space = await admin.personalWorkspace();
  const database = (await admin.post("/api/databases", { workspaceId: space, title: "Synthetic items" })).json().database;
  const file = (await admin.post(`/api/databases/${database.id}/properties`, { name: "Images", type: "file" })).json().property.id as string;
  const note = (await admin.post(`/api/databases/${database.id}/properties`, { name: "Note", type: "text" })).json().property.id as string;
  const row = async (title = "Item") => (await admin.post(`/api/databases/${database.id}/rows`, { title, values: {} })).json().row.id as string;
  const send = (items: unknown[], c: Client = admin) => c.post(`/api/databases/${database.id}/image-imports`, { items });
  const cell = async (rowId: string) => ((await admin.get(`/api/databases/${database.id}/rows/${rowId}`)).json().row.values[file] ?? []) as { id: string; name: string }[];
  return { app, admin, space, host, databaseId: database.id as string, file, note, row, send, cell };
}

describe("importing images from addresses", () => {
  it("attaches images to rows and file cells, reports each failure, and never downloads a repeat twice", async () => {
    const f = await fixture();
    const [a, b, c] = [await f.row("A"), await f.row("B"), await f.row("C")];
    const res = await f.send([
      { rowId: a, url: `${f.host.origin}/img/one.png`, propertyId: "Images", operationKey: "k1" },
      { rowId: b, url: `${f.host.origin}/img/two.png`, operationKey: "k2", name: "Front" },
      { rowId: c, url: `${f.host.origin}/text.png`, propertyId: f.file, operationKey: "k3" },
      { rowId: c, url: `${f.host.origin}/big.png`, propertyId: f.file, operationKey: "k4" },
      { rowId: c, url: `${f.host.origin}/missing.png`, propertyId: f.file, operationKey: "k5" },
      { rowId: c, url: "ftp://example.org/x.png", operationKey: "k6" },
      { rowId: c, url: `${f.host.origin}/img/x.png`, propertyId: f.note, operationKey: "k7" },
      { rowId: c, url: `${f.host.origin}/img/x.png`, propertyId: "Nope", operationKey: "k8" },
    ]);
    expect(res.statusCode).toBe(200);
    const { results, summary } = res.json();
    expect(summary).toEqual({ attached: 2, failed: 3, rejected: 3 });
    expect(results.map((r: { status: string; code?: string }) => r.code ?? r.status)).toEqual(["attached", "attached", "not_an_image", "too_large", "download_failed", "invalid_url", "not_a_file_property", "unknown_property"]);
    expect(results[4].retryable).toBe(true);
    expect(results[2].retryable).toBe(false);
    expect(await f.cell(a)).toEqual([{ id: results[0].attachmentId, name: "one.png" }]);
    expect(await f.cell(b)).toEqual([]);
    expect((await f.admin.get(`/api/attachments/${results[1].attachmentId}`)).statusCode).toBe(200);

    // The same keys again: nothing is downloaded, nothing is duplicated.
    const before = f.host.hits.length;
    const again = await f.send([
      { rowId: a, url: `${f.host.origin}/img/one.png`, propertyId: "Images", operationKey: "k1" },
      { rowId: b, url: `${f.host.origin}/img/two.png`, operationKey: "k2" },
    ]);
    expect(again.json().results.map((r: { status: string; attachmentId: string }) => [r.status, r.attachmentId])).toEqual([["replayed", results[0].attachmentId], ["replayed", results[1].attachmentId]]);
    expect(f.host.hits.length).toBe(before);
    expect(await f.cell(a)).toHaveLength(1);
    // A new key on the same row adds a second file; an image attached without a cell can still be put in one later.
    const more = await f.send([{ rowId: a, url: `${f.host.origin}/img/three.png`, propertyId: "Images", operationKey: "k9" }, { rowId: b, url: `${f.host.origin}/img/two.png`, propertyId: "Images", operationKey: "k2" }]);
    expect(more.json().summary).toEqual({ attached: 1, replayed: 1 });
    expect(await f.cell(a)).toHaveLength(2);
    expect(await f.cell(b)).toEqual([{ id: results[1].attachmentId, name: "Front.png" }]);
  });

  it("takes 100 images in one call, and refuses 101 or a repeated key", async () => {
    const f = await fixture();
    const rows = await Promise.all(Array.from({ length: 100 }, (_, i) => f.row(`Row ${i}`)));
    const items = rows.map((rowId, i) => ({ rowId, url: `${f.host.origin}/img/${i}.png`, propertyId: f.file, operationKey: `sku-${i}` }));
    const res = await f.send(items);
    expect(res.json().summary).toEqual({ attached: 100 });
    expect(f.host.hits).toHaveLength(100);
    expect((await f.cell(rows[99]!))).toHaveLength(1);
    expect((await f.send([...items, items[0]!])).statusCode).toBe(400);
    expect((await f.send([items[0]!, items[0]!])).json().error).toBe("duplicate_operation_key");
  });

  it("keeps each row's own rights: locked rows, rows of another database and people who cannot edit", async () => {
    const f = await fixture();
    const a = await f.row("Locked");
    await f.admin.patch(`/api/pages/${a}`, { locked: true });
    const other = (await f.admin.post("/api/databases", { workspaceId: f.space, title: "Other" })).json().database.id as string;
    const foreign = (await f.admin.post(`/api/databases/${other}/rows`, { values: {} })).json().row.id as string;
    const open = await f.row("Open");
    const alice = await inviteUser(f.app, f.admin, { name: "Alice", email: "alice@example.com", password: "motdepasse-alice" });
    const item = (rowId: string, key: string) => ({ rowId, url: `${f.host.origin}/img/x.png`, operationKey: key });
    const res = await f.send([item(a, "a"), item(foreign, "b"), item(open, "c"), item("missing", "d")]);
    expect(res.json().results.map((r: { status: string; code?: string }) => r.code ?? r.status)).toEqual(["locked", "not_found", "attached", "not_found"]);
    expect((await f.send([item(open, "e")], alice)).statusCode).toBe(404);
  });

  it("refuses local addresses on a real server, and honors the administrators' host list on every redirection", async () => {
    const f = await fixture(false);
    const row = await f.row();
    const item = (path: string, key: string) => ({ rowId: row, url: `${f.host.origin}${path}`, operationKey: key });
    const blocked = await f.send([item("/img/a.png", "a"), { rowId: row, url: "http://169.254.169.254/latest/meta-data", operationKey: "b" }, { rowId: row, url: "http://[::1]:1/x.png", operationKey: "c" }]);
    expect(blocked.json().results.map((r: { code: string }) => r.code)).toEqual(["url_not_allowed", "url_not_allowed", "url_not_allowed"]);
    expect(f.host.hits).toHaveLength(0);

    const g = await fixture();
    const r2 = await g.row();
    const send = (path: string, key: string) => g.send([{ rowId: r2, url: `${g.host.origin}${path}`, operationKey: key }]).then((res) => res.json().results[0]);
    expect((await g.admin.put("/api/admin/settings", { imageImportHosts: ["example.org"] })).statusCode).toBe(200);
    expect(await send("/img/a.png", "a")).toMatchObject({ status: "rejected", code: "host_not_allowed" });
    expect(g.host.hits).toHaveLength(0);
    await g.admin.put("/api/admin/settings", { imageImportHosts: ["127.0.0.1"] });
    expect(await send("/img/a.png", "a")).toMatchObject({ status: "attached" });
    // Allowed here, but the redirect leaves the list.
    expect(await send("/hop.png", "b")).toMatchObject({ status: "rejected", code: "host_not_allowed" });
    expect((await g.admin.put("/api/admin/settings", { imageImportHosts: ["not a host"] })).statusCode).toBe(400);
    expect(hostAllowed(["example.org"], new URL("https://cdn.example.org/a.png"))).toBe(true);
    expect(hostAllowed(["example.org"], new URL("https://badexample.org/a.png"))).toBe(false);
    expect(hostAllowed([], new URL("https://anything.example/a.png"))).toBe(true);
  });

  it("derives one stable attachment id per person, row and key", () => {
    const id = importedAttachmentId("u1", "r1", "k");
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(importedAttachmentId("u1", "r1", "k")).toBe(id);
    expect(new Set([importedAttachmentId("u2", "r1", "k"), importedAttachmentId("u1", "r2", "k"), importedAttachmentId("u1", "r1", "j")]).size).toBe(3);
  });

  it("is an MCP tool for write tokens only, with activity recorded", async () => {
    const f = await fixture();
    const row = await f.row();
    const base = await f.app.listen({ port: 0, host: "127.0.0.1" });
    const connect = async (readOnly: boolean) => {
      const token = (await f.admin.post("/api/tokens", { name: readOnly ? "Reader" : "Writer", workspaceIds: [f.space], readOnly, expiresInDays: null })).json().token as string;
      const client = new McpClient({ name: "synthetic", version: "1.0.0" });
      await client.connect(new StreamableHTTPClientTransport(new URL(base + "/mcp"), { requestInit: { headers: { authorization: "Bearer " + token } } }));
      cleanups.push(() => client.close());
      return client;
    };
    expect((await (await connect(true)).listTools()).tools.map((t) => t.name)).not.toContain("import_images_from_urls");
    const writer = await connect(false);
    expect((await writer.listTools()).tools.map((t) => t.name)).toContain("import_images_from_urls");
    const out = await writer.callTool({ name: "import_images_from_urls", arguments: { databaseId: f.databaseId, items: [{ rowId: row, url: `${f.host.origin}/img/mcp.png`, propertyId: "Images", operationKey: "sku-1" }] } }) as { isError?: boolean; content: { text: string }[] };
    expect(out.isError ?? false).toBe(false);
    expect(JSON.parse(out.content[0]!.text).summary).toEqual({ attached: 1 });
    expect(await f.cell(row)).toHaveLength(1);
    expect((await f.admin.get("/api/tokens/activity")).json().activity.map((a: { action: string }) => a.action)).toContain("file.upload");
    const tooMany = await writer.callTool({ name: "import_images_from_urls", arguments: { databaseId: f.databaseId, items: Array.from({ length: 101 }, (_, i) => ({ rowId: row, url: `${f.host.origin}/img/${i}.png`, operationKey: `k${i}` })) } }) as { isError?: boolean };
    expect(tooMany.isError).toBe(true);
  });
});

describe("setting row covers in bulk", () => {
  it("sets covers from addresses and attachments, keeps repeats idempotent and refuses per item", async () => {
    const f = await fixture();
    const [a, b, c, d, e] = [await f.row("A"), await f.row("B"), await f.row("C"), await f.row("D"), await f.row("E")];
    const send = (items: unknown[], client: Client = f.admin) => client.post(`/api/databases/${f.databaseId}/cover-imports`, { items });
    const cover = async (rowId: string) => (await f.admin.get(`/api/pages/${rowId}`)).json().page as { cover: string | null; coverPosition: number };

    // An address (PNG and AVIF), and a file already attached to the row.
    const first = await send([
      { rowId: a, url: `${f.host.origin}/img/one.png`, coverPosition: 20, operationKey: "k1" },
      { rowId: b, url: `${f.host.origin}/pic.avif`, operationKey: "k2" },
    ]);
    expect(first.statusCode).toBe(200);
    const { results } = first.json();
    expect(results.map((r: { status: string }) => r.status)).toEqual(["applied", "applied"]);
    expect(await cover(a)).toMatchObject({ cover: `/api/attachments/${results[0].attachmentId}`, coverPosition: 20 });
    expect(await cover(b)).toMatchObject({ cover: `/api/attachments/${results[1].attachmentId}`, coverPosition: 50 });
    const hits = f.host.hits.length;

    // A repeat downloads nothing and changes nothing; another position changes only the position.
    const again = (await send([{ rowId: a, url: `${f.host.origin}/img/one.png`, coverPosition: 20, operationKey: "k1" }])).json();
    expect(again.results[0]).toMatchObject({ status: "replayed", attachmentId: results[0].attachmentId });
    expect(f.host.hits.length).toBe(hits);
    const moved = (await send([{ rowId: a, attachmentId: results[0].attachmentId, coverPosition: 80, operationKey: "k1" }])).json();
    expect(moved.results[0].status).toBe("applied");
    expect((await cover(a)).coverPosition).toBe(80);

    // Per-item refusals: not an image, a file of another row, a locked row, a missing row, a duplicate row.
    const refused = (await send([
      { rowId: c, url: `${f.host.origin}/text.png`, operationKey: "k3" },
      { rowId: e, attachmentId: results[0].attachmentId, operationKey: "k4" },
      { rowId: "no-such-row", url: `${f.host.origin}/img/x.png`, operationKey: "k5" },
      { rowId: d, url: "ftp://example.org/x.png", operationKey: "k6" },
    ])).json();
    expect(refused.results.map((r: { code?: string }) => r.code)).toEqual(["not_an_image", "attachment_not_found", "not_found", "invalid_url"]);
    expect((await cover(c)).cover).toBeNull();
    expect((await f.admin.patch(`/api/pages/${d}`, { locked: true })).statusCode).toBe(200);
    const locked = (await send([{ rowId: d, url: `${f.host.origin}/img/y.png`, operationKey: "k7" }])).json();
    expect(locked.results[0]).toMatchObject({ status: "rejected", retryable: false });
    expect((await cover(d)).cover).toBeNull();
    expect((await send([{ rowId: a, url: `${f.host.origin}/img/z.png`, operationKey: "k8" }, { rowId: a, url: `${f.host.origin}/img/z.png`, operationKey: "k9" }])).statusCode).toBe(400);
    expect((await send([{ rowId: a, operationKey: "k10" }])).statusCode).toBe(400);
  });
});
