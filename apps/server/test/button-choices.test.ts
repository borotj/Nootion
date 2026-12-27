import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { Client, makeApp, setupAdmin } from "./helpers.js";

let app: FastifyInstance;
let owner: Client;
let team: string;
type Db = { id: string; title: string };
let expenses: Db;
let categories: Db;
let kind: string;
let linked: string;
let food: string;
const NOW = "2026-01-02T03:04";

async function database(workspaceId: string, title: string): Promise<Db> {
  const d = (await owner.post("/api/databases", { workspaceId, parentId: null, title })).json().database;
  return { id: d.id, title: d.properties.find((p: { type: string }) => p.type === "title").id };
}
const column = async (db: Db, name: string, type: string, config: object) => (await owner.post(`/api/databases/${db.id}/properties`, { name, type, config })).json().property.id as string;
const row = async (db: Db, title: string) => (await owner.post(`/api/databases/${db.id}/rows`, { title })).json().row.id as string;

beforeEach(async () => {
  app = await makeApp();
  owner = await setupAdmin(app);
  team = (await owner.post("/api/workspaces", { name: "Team" })).json().workspace.id;
  expenses = await database(team, "Expenses");
  categories = await database(team, "Categories");
  kind = await column(expenses, "Kind", "select", { options: [{ id: "a", name: "Travel", color: "blue" }] });
  linked = await column(expenses, "Category", "relation", { databaseId: categories.id });
  food = await row(categories, "Food");
});
afterEach(async () => { await app.close(); });

const source = (propertyId: string, db = expenses) => ({ databaseId: db.id, propertyId });
const config = (fields: object[], values: Record<string, string>) => ({
  label: "Add",
  form: { title: "New", fields },
  steps: [{ type: "add_row", databaseId: expenses.id, values }],
});
const field = (label: string, propertyId: string) => ({ id: label, label, type: "select", required: true, source: source(propertyId) });
async function button(cfg: object) {
  const page = await owner.createPage(team, "Entry");
  const content = { type: "doc", content: [{ type: "buttonBlock", attrs: { id: "b1", config: cfg } }] };
  expect((await owner.put(`/api/pages/${page}/content`, { content })).statusCode).toBe(200);
  return page;
}
const both = () => config([field("Kind", kind), field("Category", linked)], { [kind]: "{{form.Kind}}", [linked]: "{{form.Category}}" });
const choices = async (page: string) => (await owner.post("/api/buttons/choices", { source: { kind: "block", pageId: page, blockId: "b1" } })).json().fields;
const run = (page: string, form: object) => owner.post("/api/buttons/run", { now: NOW, source: { kind: "block", pageId: page, blockId: "b1" }, form });
const rows = async () => (await owner.post(`/api/databases/${expenses.id}/query`, {})).json().rows;

describe("form choices read from a column", () => {
  it("follow the column and write what was picked", async () => {
    const page = await button(both());
    expect((await choices(page)).map((f: { choices: unknown }) => f.choices)).toEqual([[{ value: "Travel", label: "Travel" }], [{ value: food, label: "Food" }]]);
    await owner.patch(`/api/databases/${expenses.id}/properties/${kind}`, { config: { options: [{ id: "a", name: "Travel", color: "blue" }, { id: "b", name: "Rent", color: "red" }] } });
    const home = await row(categories, "Home");
    expect((await choices(page))[0].choices).toHaveLength(2);
    const sent = await run(page, { Kind: "Rent", Category: home });
    expect(sent.statusCode, sent.body).toBe(200);
    expect((await rows())[0].values).toMatchObject({ [kind]: "b", [linked]: [home] });
    expect((await run(page, { Kind: "Nope", Category: home })).statusCode).toBe(400);
  });

  it("say when the source is gone, and write nothing", async () => {
    const page = await button(config([field("Kind", "missing")], {}));
    expect((await run(page, { Kind: "Travel" })).statusCode).toBe(400);
    expect(await rows()).toHaveLength(0);
  });

  it("are shown by a public link for options only", async () => {
    const related = await button(both());
    expect((await owner.put("/api/buttons/public-link", { pageId: related, blockId: "b1" })).statusCode).toBe(400);
    const page = await button(config([field("Kind", kind)], { [kind]: "{{form.Kind}}" }));
    const { link } = (await owner.put("/api/buttons/public-link", { pageId: page, blockId: "b1" })).json();
    const anon = new Client(app);
    expect((await anon.get(`/api/forms/${link.token}`)).json().fields[0].choices).toEqual([{ value: "Travel", label: "Travel" }]);
    expect((await anon.post(`/api/forms/${link.token}`, { now: NOW, form: { Kind: "Travel" } })).statusCode).toBe(200);
  });

  it("can only be set by a token on a column it reaches", async () => {
    const out = (await owner.post("/api/workspaces", { name: "Out" })).json().workspace.id;
    const far = await database(out, "Far");
    const farColumn = await column(far, "Kind", "select", { options: [] });
    const page = await owner.createPage(team, "Entry");
    const token = (await owner.post("/api/tokens", { name: "Agent", workspaceIds: [team], readOnly: false, expiresInDays: null })).json().token;
    const create = (src: object) =>
      app.inject({
        method: "POST",
        url: `/api/pages/${page}/button-blocks`,
        headers: { authorization: `Bearer ${token}` },
        payload: { label: "Add", form: { fields: [{ id: "f", label: "Kind", type: "select", source: src }] }, steps: [{ type: "add_row", databaseId: expenses.id, values: {} }] },
      });
    expect((await create(source(farColumn, far))).statusCode).toBeGreaterThanOrEqual(400);
    expect((await create(source("missing"))).statusCode).toBe(400);
    expect((await create(source(kind))).statusCode).toBe(200);
  });
});
