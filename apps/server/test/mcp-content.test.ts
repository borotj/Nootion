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
  pageId = await boris.createPage(space, "Host");
  base = await app.listen({ port: 0, host: "127.0.0.1" });
});

afterEach(async () => {
  await app.close();
});

async function connect() {
  const token = (await boris.post("/api/tokens", { name: "Agent", workspaceIds: [space], readOnly: false, expiresInDays: null })).json().token as string;
  const client = new McpClient({ name: "test", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } } }));
  return async (name: string, args: Record<string, unknown> = {}) => {
    const res = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: { text: string }[] };
    return { error: res.isError ?? false, text: res.content[0]!.text };
  };
}

type Node = { type: string; text?: string; attrs?: Record<string, unknown>; marks?: { type: string }[]; content?: Node[] };
const content = async (): Promise<Node[]> => (await boris.get(`/api/pages/${pageId}/content`)).json().content.content;
const read = async (): Promise<string> => (await boris.get(`/api/pages/${pageId}/content`)).json().markdown;
const set = async (nodes: Node[]) => expect((await boris.put(`/api/pages/${pageId}/content`, { content: { type: "doc", content: nodes } })).statusCode).toBe(200);
const p = (text: string, attrs?: Record<string, unknown>): Node => ({ type: "paragraph", ...(attrs ? { attrs } : {}), content: [{ type: "text", text }] });
const h = (text: string): Node => ({ type: "heading", attrs: { level: 2 }, content: [{ type: "text", text }] });

/** Blocks Markdown does not carry in full: a color, a link to a page, a column group. */
const rich = (): Node[] => [
  p("Tinted", { color: "red" }),
  { type: "paragraph", content: [{ type: "pageLink", attrs: { pageId, title: "Host" } }] },
  { type: "columns", content: [{ type: "column", content: [p("Left")] }, { type: "column", content: [p("Right")] }] },
  h("Notes"),
  p("Old note"),
];

describe("MCP page content fidelity", () => {
  it("writes callouts, toggles, underline and highlight, and leaves wiki syntax alone", async () => {
    const mcp = await connect();
    const markdown = "> 💡 Tip\n\n<details>\n<summary>More</summary>\n\nBody\n\n</details>\n\n<u>under</u> ==lit== [[Name]] %%kept%%";
    expect((await mcp("replace_page_content", { pageId, markdown })).error).toBe(false);
    const nodes = await content();
    expect(nodes.map((n) => n.type)).toEqual(["callout", "details", "paragraph"]);
    const last = nodes[2]!.content!;
    expect(last.flatMap((n) => n.marks?.map((m) => m.type) ?? [])).toEqual(["underline", "highlight"]);
    expect(last.map((n) => n.text).join("")).toBe("under lit [[Name]] %%kept%%");
  });

  it("leaves REST Markdown as it was", async () => {
    expect((await boris.put(`/api/pages/${pageId}/content`, { markdown: "> 💡 Tip" })).statusCode).toBe(200);
    expect((await content())[0]!.type).toBe("blockquote");
  });

  it("changes nothing when the page is written back as read", async () => {
    await set(rich());
    const before = await content();
    const mcp = await connect();
    const res = await mcp("replace_page_content", { pageId, markdown: await read() });
    expect(res.error, res.text).toBe(false);
    expect(await content()).toEqual(before);
  });

  it("keeps untouched blocks through an edit elsewhere", async () => {
    await set(rich());
    const before = await content();
    const mcp = await connect();
    const res = await mcp("replace_page_content", { pageId, markdown: (await read()).replace("Old note", "New note") });
    expect(res.error, res.text).toBe(false);
    const after = await content();
    expect(after.slice(0, -1)).toEqual(before.slice(0, -1));
    expect(after.at(-1)!.content![0]!.text).toBe("New note");
  });

  it("refuses to lose what Markdown cannot write, unless confirmed", async () => {
    await set([...rich(), { type: "calendarBlock", attrs: { sources: [] } }]);
    const before = await content();
    const mcp = await connect();
    const res = await mcp("replace_page_content", { pageId, markdown: "Only this" });
    expect(res.error).toBe(true);
    for (const kind of ["paragraph", "columns", "calendarBlock"]) expect(res.text).toContain(kind);
    expect(await content()).toEqual(before);
    expect((await mcp("replace_page_content", { pageId, markdown: "Only this", confirmLoss: true })).error).toBe(false);
    expect((await content()).map((n) => n.type)).toEqual(["paragraph"]);
  });

  it("applies the same rule inside a section", async () => {
    await set([h("Notes"), p("Tinted", { color: "red" }), p("Plain")]);
    const mcp = await connect();
    const kept = await mcp("replace_page_section", { pageId, heading: "Notes", markdown: "Tinted\n\nOther" });
    expect(kept.error, kept.text).toBe(false);
    expect((await content())[1]!.attrs?.color).toBe("red");
    expect((await mcp("replace_page_section", { pageId, heading: "Notes", markdown: "Gone" })).error).toBe(true);
    expect((await mcp("replace_page_section", { pageId, heading: "Notes", markdown: "Gone", confirmLoss: true })).error).toBe(false);
  });
});
