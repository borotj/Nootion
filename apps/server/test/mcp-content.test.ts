import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { Client as McpClient } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { writeContent } from "../src/collab.js";
import { Client, inviteUser, makeApp, setupAdmin } from "./helpers.js";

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

async function connect(spaces = [space]) {
  const token = (await boris.post("/api/tokens", { name: "Agent", workspaceIds: spaces, readOnly: false, expiresInDays: null })).json().token as string;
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

  it("reads callouts in REST Markdown too", async () => {
    expect((await boris.put(`/api/pages/${pageId}/content`, { markdown: "> 💡 Tip" })).statusCode).toBe(200);
    expect((await content())[0]!.type).toBe("callout");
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
    for (const kind of ["paragraph", "columns"]) expect(res.text).toContain(kind);
    expect(await content()).toEqual(before);
    expect((await mcp("replace_page_content", { pageId, markdown: "Only this", confirmLoss: true })).error).toBe(false);
    // A calendar without a source has no Markdown: a rewrite cannot drop it.
    expect((await content()).map((n) => n.type)).toEqual(["paragraph", "calendarBlock"]);
  });

  it("never flattens blocks indented under a block of text", async () => {
    const nested = (): Node => ({ type: "nestedBlock", content: [p("Parent"), p("Child")] });
    await set([h("Notes"), nested(), p("Tail")]);
    const before = await content();
    const mcp = await connect();
    const markdown = await read();
    // Written back as read, or edited around: the blocks stay indented.
    expect((await mcp("replace_page_content", { pageId, markdown })).error).toBe(false);
    expect((await mcp("replace_page_content", { pageId, markdown: markdown.replace("Tail", "End") })).error).toBe(false);
    expect((await content())[1]).toEqual(before[1]);
    // Changed: refused by every rewrite, the block tools included, and nothing moves.
    const changed = (await read()).replace("Child", "Other");
    const now = await content();
    for (const res of [
      await mcp("replace_page_content", { pageId, markdown: changed }),
      await mcp("replace_page_section", { pageId, heading: "Notes", markdown: "Parent\n\nOther\n\nEnd" }),
      await mcp("update_page_block", { pageId, path: [1], markdown: "Parent\n\nOther", expectedRevision: JSON.parse((await mcp("list_page_blocks", { pageId })).text).revision }),
    ]) {
      expect(res.error).toBe(true);
      expect(res.text).toContain("nestedBlock");
    }
    expect(await content()).toEqual(now);
  });

  it("ends a section at a heading that holds indented blocks, and leaves that one whole", async () => {
    await set([h("A"), p("In A"), { type: "nestedBlock", content: [h("B"), p("Child")] }, p("In B")]);
    const before = await content();
    const mcp = await connect();
    const res = await mcp("replace_page_section", { pageId, heading: "A", markdown: "New" });
    expect(res.error, res.text).toBe(false);
    expect((await content()).slice(2)).toEqual(before.slice(2));
    expect((await mcp("replace_page_section", { pageId, heading: "B", markdown: "New" })).text).toContain("indented");
    // The same for a heading indented under a block of text.
    await set([h("A"), p("In A"), { type: "nestedBlock", content: [p("Line"), h("C")] }, p("In C")]);
    const again = await content();
    expect((await mcp("replace_page_section", { pageId, heading: "A", markdown: "New" })).error).toBe(false);
    expect((await content()).slice(2)).toEqual(again.slice(2));
  });

  it("keeps wiki syntax as written in a captured note", async () => {
    // The inbox is in the personal space.
    const mcp = await connect([space, await boris.personalWorkspace()]);
    const res = await mcp("capture_to_inbox", { title: "Note", text: "see [[Roadmap]] and %%kept%%" });
    expect(res.error, res.text).toBe(false);
    const saved = (await boris.get(`/api/pages/${JSON.parse(res.text).id}/content`)).json().content.content as Node[];
    expect(saved[0]!.content!.map((n) => n.text).join("")).toBe("see [[Roadmap]] and %%kept%%");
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

describe("MCP block edits", () => {
  const list = async (mcp: Awaited<ReturnType<typeof connect>>, id = pageId) =>
    JSON.parse((await mcp("list_page_blocks", { pageId: id })).text) as { revision: string; blocks: { path: number[]; type: string; preview: string }[] };
  const texts = async () => (await list(await connect())).blocks.map((b) => `${b.path.join(".")} ${b.type} ${b.preview}`);

  it("adds a link to the end of a line above the first heading, and nothing else changes", async () => {
    await set([{ type: "paragraph", attrs: { color: "blue" }, content: [{ type: "pageLink", attrs: { pageId, title: "Host" } }] }, h("Notes"), p("Body")]);
    const before = await content();
    const mcp = await connect();
    const { revision, blocks } = await list(mcp);
    const res = await mcp("update_page_block", { pageId, expectedRevision: revision, path: [0], markdown: `${blocks[0]!.preview} · [More](https://example.org)` });
    expect(res.error, res.text).toBe(false);
    const after = await content();
    expect(after.slice(1)).toEqual(before.slice(1));
    expect(after[0]!.attrs).toEqual({ color: "blue" });
    expect(after[0]!.content!.map((n) => n.type)).toEqual(["pageLink", "text", "text"]);
  });

  it("inserts, moves into containers and back, and duplicates without losing blocks", async () => {
    const chart = { type: "chart", attrs: { blockId: "c1", databaseId: "d1" } };
    await set([p("A"), chart, { type: "callout", attrs: { emoji: "💡" }, content: [p("In")] }, { type: "columns", content: [{ type: "column", content: [p("L")] }, { type: "column", content: [p("R")] }] }]);
    const mcp = await connect();
    const step = async (name: string, args: Record<string, unknown>) => {
      const res = await mcp(name, { pageId, expectedRevision: (await list(mcp)).revision, ...args });
      expect(res.error, res.text).toBe(false);
    };
    await step("move_page_block", { path: [1], position: { parentPath: [2] } });
    expect((await content())[1]!.content!.map((n) => n.type)).toEqual(["paragraph", "chart"]);
    await step("move_page_block", { path: [1, 1], position: { afterPath: [2, 0, 0] } });
    expect((await content())[2]!.content![0]!.content![1]).toMatchObject(chart);
    await step("move_page_block", { path: [2, 0, 1], position: { beforePath: [0] } });
    expect((await content())[0]).toMatchObject(chart);
    await step("insert_page_blocks", { position: { afterPath: [1] }, markdown: "New" });
    await step("move_page_block", { path: [1], count: 2, position: { parentPath: [] } });
    await step("move_page_block", { path: [2, 1], position: { beforePath: [2, 0] } });
    await step("insert_page_blocks", { position: { parentPath: [2] }, block: { type: "column" } });
    await step("move_page_block", { path: [0], position: { parentPath: [] }, copy: true });
    const after = await content();
    expect(after.map((n) => n.type)).toEqual(["chart", "callout", "columns", "paragraph", "paragraph", "chart"]);
    expect(after[5]!.attrs!.blockId).not.toBe("c1");
    expect(after[2]!.content![0]!.content![0]!.content![0]!.text).toBe("R");
    expect(await texts()).toContain("3 paragraph A");
  });

  it("moves a block in and out of a toggle, removes an empty column and logs the changes", async () => {
    const col = (text?: string) => ({ type: "column", content: [text ? p(text) : { type: "paragraph" }] });
    await set([p("A"), { type: "details", content: [{ type: "detailsSummary" }, { type: "detailsContent", content: [p("In")] }] }, { type: "columns", content: [col("L"), col("R"), col()] }]);
    const mcp = await connect();
    const step = async (name: string, args: Record<string, unknown>) => {
      const res = await mcp(name, { pageId, expectedRevision: (await list(mcp)).revision, ...args });
      expect(res.error, res.text).toBe(false);
    };
    await step("move_page_block", { path: [0], position: { parentPath: [1] } });
    expect((await list(mcp)).blocks.map((b) => b.preview)).toContain("A");
    await step("move_page_block", { path: [0, 1, 1], position: { beforePath: [0] } });
    await step("delete_page_block", { path: [2, 2], confirm: true });
    expect((await content())[2]!.content).toHaveLength(2);
    const { activity } = (await boris.get("/api/tokens/activity")).json();
    expect(activity.map((a: { action: string }) => a.action)).toContain("page.update");
  });

  it("moves text to another page, but not what belongs to its page", async () => {
    const other = await boris.createPage(space, "Other");
    await set([p("Move me"), { type: "buttonBlock", attrs: { id: "b1", config: null } }]);
    const mcp = await connect();
    const move = async (path: number[]) =>
      mcp("move_page_block", { pageId, path, expectedRevision: (await list(mcp)).revision, targetPageId: other, targetExpectedRevision: (await list(mcp, other)).revision, position: { parentPath: [] } });
    expect((await move([1])).error).toBe(true);
    const res = await move([0]);
    expect(res.error, res.text).toBe(false);
    expect((await content()).map((n) => n.type)).toEqual(["buttonBlock"]);
    expect((await list(mcp, other)).blocks.map((b) => b.preview)).toContain("Move me");
  });

  it("refuses a stale revision, a locked page, a non-Markdown block and a read-only token", async () => {
    await set([p("A"), { type: "chart", attrs: { blockId: "c1" } }]);
    const before = await content();
    const mcp = await connect();
    const { revision } = await list(mcp);
    expect((await mcp("insert_page_blocks", { pageId, expectedRevision: "stale", position: { parentPath: [] }, markdown: "x" })).error).toBe(true);
    expect((await mcp("update_page_block", { pageId, expectedRevision: revision, path: [1], markdown: "x" })).text).toContain("chart");
    await boris.patch(`/api/pages/${pageId}`, { locked: true });
    expect((await mcp("move_page_block", { pageId, expectedRevision: revision, path: [0], position: { parentPath: [] } })).error).toBe(true);
    const token = (await boris.post("/api/tokens", { name: "Reader", workspaceIds: [space], readOnly: true, expiresInDays: null })).json().token;
    const res = await app.inject({ method: "POST", url: `/api/pages/${pageId}/blocks/insert`, headers: { authorization: `Bearer ${token}` }, payload: { expectedRevision: revision, position: { parentPath: [] }, markdown: "x" } });
    expect(res.statusCode).toBeGreaterThanOrEqual(400);
    expect(await content()).toEqual(before);
  });

  it("keeps a block without Markdown where it is through a rewrite", async () => {
    const toc: Node = { type: "tableOfContents" };
    await set([p("Intro"), toc, h("Notes"), p("Old note"), toc]);
    const mcp = await connect();
    const types = async () => (await content()).map((n) => n.type);
    const faithful = await mcp("replace_page_content", { pageId, markdown: `${await read()}\n\nAdded` });
    expect(faithful.error, faithful.text).toBe(false);
    expect(await types()).toEqual(["paragraph", "tableOfContents", "heading", "paragraph", "tableOfContents", "paragraph"]);
    expect((await mcp("replace_page_content", { pageId, markdown: "Rewritten" })).error).toBe(false);
    expect(await types()).toEqual(["paragraph", "tableOfContents", "tableOfContents"]);

    await set([h("Notes"), p("Old note"), toc]);
    const section = await mcp("replace_page_section", { pageId, heading: "Notes", markdown: "New note" });
    expect(section.error, section.text).toBe(false);
    expect(await types()).toEqual(["heading", "paragraph", "tableOfContents"]);
  });

  it("fills an empty paragraph in place", async () => {
    await set([p("Before"), { type: "paragraph" }]);
    const mcp = await connect();
    const { revision } = JSON.parse((await mcp("list_page_blocks", { pageId })).text) as { revision: string };
    const res = await mcp("update_page_block", { pageId, expectedRevision: revision, path: [1], markdown: "Filled" });
    expect(res.error, res.text).toBe(false);
    expect(await read()).toBe("Before\n\nFilled");
  });

  it("reads a toggle that opens and closes on the line of its summary", async () => {
    const mcp = await connect();
    const markdown = [
      "<details><summary>One line</summary>Body</details>",
      "<details><summary>Outer</summary>\n\n<details><summary>Inner</summary>\n\nDeep\n\n</details>\n\n</details>",
      "```\n<details><summary>Code</summary>\n```",
    ].join("\n\n");
    expect((await mcp("replace_page_content", { pageId, markdown })).error).toBe(false);
    const nodes = await content();
    expect(nodes.map((n) => n.type)).toEqual(["details", "details", "codeBlock"]);
    expect(nodes[0]!.content![1]!.content!.map((n) => n.type)).toEqual(["paragraph"]);
    expect(nodes[1]!.content![1]!.content!.map((n) => n.type)).toEqual(["details"]);
  });
});

describe("MCP tools for upstream 6.3 and 6.4", () => {
  const json = async (mcp: Awaited<ReturnType<typeof connect>>, name: string, args: Record<string, unknown> = {}) => {
    const res = await mcp(name, args);
    expect(res.error, res.text).toBe(false);
    return JSON.parse(res.text);
  };
  /** The editor's JSON of a page, as read_page gives it after its description. */
  const readJson = async (mcp: Awaited<ReturnType<typeof connect>>, id = pageId) => {
    const { text } = await mcp("read_page", { pageId: id, format: "json" });
    return JSON.parse(text.slice(text.indexOf("\n\n") + 2)) as { type: "doc"; content: Node[] };
  };

  it("says who the connection acts as", async () => {
    const me = await json(await connect(), "whoami");
    expect(me).toMatchObject({ role: "admin", connection: { name: "Agent", spaceIds: [space], readOnly: false } });
    expect(me.id).toBeTruthy();
  });

  it("creates and adds to pages with the editor's JSON, one form of content at a time", async () => {
    const mcp = await connect();
    const doc = { type: "doc", content: [p("Tinted", { color: "red" })] };
    const { id } = await json(mcp, "create_page", { spaceId: space, title: "Wide", fullWidth: true, content: doc });
    expect((await readJson(mcp, id)).content[0]!.attrs).toMatchObject({ color: "red" });
    expect(await json(mcp, "list_pages", { spaceId: space })).toContainEqual(expect.objectContaining({ id, fullWidth: true }));
    await json(mcp, "append_to_page", { pageId: id, content: doc });
    expect((await readJson(mcp, id)).content.filter((n) => n.attrs?.color === "red")).toHaveLength(2);
    expect((await mcp("append_to_page", { pageId: id, content: doc, markdown: "Both" })).error).toBe(true);
    expect((await mcp("append_to_page", { pageId: id })).error).toBe(true);
    // The token limits on buttons hold for JSON content too.
    const button = { type: "buttonBlock", attrs: { config: { label: "Go", steps: [{ type: "webhook", url: "https://example.org/hook" }], form: null } } };
    expect((await mcp("append_to_page", { pageId: id, content: { type: "doc", content: [button] } })).error).toBe(true);
    expect((await mcp("replace_page_content", { pageId: id, content: { type: "doc", content: [button] } })).error).toBe(true);
  });

  it("keeps mentions, dates and map blocks written back unchanged", async () => {
    const other = await (await inviteUser(app, boris, { name: "Ana", email: "ana@example.com", password: "motdepasse-ana" })).id();
    const line: Node = {
      type: "paragraph",
      content: [
        { type: "userMention", attrs: { id: "m1", userId: other, by: other } },
        { type: "dateMention", attrs: { id: "d1", date: "2030-01-01", reminder: "0", remindAt: "2030-01-01T09:00:00.000Z", remindUser: other } },
      ],
    };
    const map: Node = { type: "plugin_map__map", attrs: { data: "{}" } };
    await writeContent(app.collab, app.db, pageId, { type: "doc", content: [line, map, p("Old")] });
    const mcp = await connect();
    const before = await readJson(mcp);
    const edited = { type: "doc", content: [...before.content.slice(0, -1), p("New")] };
    expect((await mcp("replace_page_content", { pageId, content: edited })).error).toBe(false);
    expect((await readJson(mcp)).content.slice(0, 2)).toEqual(before.content.slice(0, 2));
    // A copy of a mention is a new one, and the sender's.
    const twice = { type: "doc", content: [before.content[0]!, before.content[0]!, before.content[1]!] };
    expect((await mcp("replace_page_content", { pageId, content: twice })).error).toBe(false);
    const copies = (await readJson(mcp)).content.slice(0, 2).map((n) => n.content![0]!.attrs!.by);
    expect(copies[0]).toBe(other);
    expect(copies[1]).not.toBe(other);
    // Dropping the map block takes the same flag as with Markdown.
    const without = { type: "doc", content: [p("Bare")] };
    expect((await mcp("replace_page_content", { pageId, content: without })).text).toContain("map block");
    expect((await mcp("replace_page_content", { pageId, content: without, removeMapBlocks: true })).error).toBe(false);
  });

  it("hides webhook addresses from the JSON an agent reads, and keeps them when written back", async () => {
    const config = { label: "Ping", steps: [{ type: "webhook", url: "https://example.org/hook", body: "token" }], form: null };
    await set([{ type: "buttonBlock", attrs: { id: "b1", config } }, p("Old")]);
    const before = await content();
    const mcp = await connect();
    const shown = await mcp("read_page", { pageId, format: "json" });
    expect(shown.text).not.toContain("example.org");
    expect(shown.text).not.toContain("token");
    const doc = await readJson(mcp);
    const res = await mcp("replace_page_content", { pageId, content: { type: "doc", content: [doc.content[0]!, p("New")] } });
    expect(res.error, res.text).toBe(false);
    expect((await content())[0]).toEqual(before[0]);
  });

  it("refuses content the editor would drop, and keeps links already there", async () => {
    await set([{ type: "paragraph", content: [{ type: "text", text: "Call", marks: [{ type: "link", attrs: { href: "tel:+15550100" } } as never] }] }]);
    const mcp = await connect();
    await writeContent(app.collab, app.db, pageId, { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Call", marks: [{ type: "link", attrs: { href: "tel:+15550100" } }] }] }] });
    const doc = await readJson(mcp);
    expect((await mcp("replace_page_content", { pageId, content: { type: "doc", content: [...doc.content, p("More")] } })).error).toBe(false);
    expect((await content())[0]).toEqual(doc.content[0]);
    const text = { type: "text", text: "x" };
    for (const bad of [{ type: "paragraph", content: [p("In")] }, { type: "blockquote", content: [text] }, { type: "listItem", content: [p("Alone")] }, { type: "details", content: [{ type: "detailsSummary", content: [{ type: "hardBreak" }] }, { type: "detailsContent", content: [p("In")] }] }, { type: "bulletList", content: [{ type: "listItem", content: [{ type: "bulletList" }] }] }, text]) {
      for (const name of ["append_to_page", "replace_page_content"]) expect((await mcp(name, { pageId, content: { type: "doc", content: [bad] } })).error, JSON.stringify(bad)).toBe(true);
    }
  });

  it("only adds a synced block whose source the token can read", async () => {
    const hidden = (await boris.post("/api/workspaces", { name: "Hidden" })).json().workspace.id;
    const source = await boris.post(`/api/pages/${await boris.createPage(hidden, "Secret")}/synced-blocks`, {});
    const sourceId = source.json().id as string;
    expect(sourceId).toBeTruthy();
    const other = (await boris.post("/api/databases", { workspaceId: space, parentId: null, title: "Rows" })).json().database.id as string;
    const mcp = await connect();
    const synced = { type: "doc", content: [{ type: "syncedBlock", attrs: { sourceId } }] };
    for (const name of ["append_to_page", "replace_page_content"]) expect((await mcp(name, { pageId, content: synced })).text).toContain("synced");
    for (const [name, args] of [["create_page", { spaceId: space, title: "New" }], ["add_database_row", { databaseId: other, values: {} }]] as const)
      expect((await mcp(name, { ...args, content: synced })).text, name).toContain("synced");
    expect((await (await connect([space, hidden]))("append_to_page", { pageId, content: synced })).error).toBe(false);
  });

  it("describes, duplicates and freezes columns", async () => {
    const mcp = await connect();
    const database = (await boris.post("/api/databases", { workspaceId: space, parentId: null, title: "Items" })).json().database.id as string;
    const property = await json(mcp, "create_database_property", { databaseId: database, name: "Price", type: "number", config: { description: "Before tax" } });
    expect(property.config.description).toBe("Before tax");
    const renamed = await json(mcp, "update_database_property", { databaseId: database, propertyId: property.id, config: { description: "With tax" } });
    expect(renamed.config.description).toBe("With tax");
    await json(mcp, "add_database_row", { databaseId: database, values: { Price: 3 } });
    const copy = await json(mcp, "duplicate_database_property", { databaseId: database, propertyId: property.id, name: "Price 2" });
    expect(copy.config.description).toBe("With tax");
    expect((await json(mcp, "query_database", { databaseId: database })).rows[0].values["Price 2"]).toBe(3);
    const view = await json(mcp, "create_database_view", { databaseId: database, name: "Grid" });
    const frozen = await json(mcp, "update_database_view", { databaseId: database, viewId: view.id, config: { frozenUntil: property.id } });
    expect(frozen.config.frozenUntil).toBe(property.id);
    expect((await mcp("update_database_view", { databaseId: database, viewId: view.id, config: { frozenUntil: "nowhere" } })).error).toBe(true);
  });
});
