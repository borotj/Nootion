import { describe, expect, it } from "vitest";
import { FormulaError, evaluateFormula, parseFormula, toFormulaResult, type FValue } from "@nootion/shared";
import { makeApp, setupAdmin } from "./helpers.js";

async function setup() {
  const app = await makeApp();
  const c = await setupAdmin(app);
  const ws = await c.personalWorkspace();
  const database = async (title: string) => (await c.post("/api/databases", { workspaceId: ws, parentId: null, title })).json().database;
  const property = async (db: string, name: string, type: string, config: Record<string, unknown> = {}) => {
    const res = await c.post(`/api/databases/${db}/properties`, { name, type, config });
    return { res, prop: res.json().property };
  };
  const ok = async (db: string, name: string, type: string, config: Record<string, unknown> = {}) => {
    const { res, prop } = await property(db, name, type, config);
    expect(res.statusCode, res.body).toBe(200);
    return prop;
  };
  const row = async (db: string, values: Record<string, unknown>) => (await c.post(`/api/databases/${db}/rows`, { values })).json().row.id as string;
  const values = async (db: string) => {
    const { database: d } = (await c.get(`/api/databases/${db}`)).json();
    const names = new Map<string, string>(d.properties.map((p: { id: string; name: string }) => [p.id, p.name]));
    return Object.fromEntries(d.rows.map((r: { title: string; values: Record<string, unknown> }) =>
      [r.title, Object.fromEntries(Object.entries(r.values).map(([k, v]) => [names.get(k), v]))])) as Record<string, Record<string, unknown>>;
  };
  return { c, database, property, ok, row, values };
}

const titleOf = (d: { properties: { type: string; name: string }[] }) => d.properties.find(p => p.type === "title")!.name;

describe("rollups", () => {
  it("rolls up a rollup across two levels of relations", async () => {
    const { database, ok, row, values } = await setup();
    const [clients, projects, tasks] = [await database("Clients"), await database("Projects"), await database("Tasks")];
    const hours = await ok(tasks.id, "Hours", "number");
    const projectTasks = await ok(projects.id, "Tasks", "relation", { databaseId: tasks.id });
    const projectHours = await ok(projects.id, "Hours", "rollup", { relationPropertyId: projectTasks.id, targetPropertyId: hours.id, rollupFunction: "sum" });
    const clientProjects = await ok(clients.id, "Projects", "relation", { databaseId: projects.id });
    await ok(clients.id, "Hours", "rollup", { relationPropertyId: clientProjects.id, targetPropertyId: projectHours.id, rollupFunction: "sum" });
    await ok(clients.id, "Average", "rollup", { relationPropertyId: clientProjects.id, targetPropertyId: projectHours.id, rollupFunction: "average" });
    const t = await Promise.all([1.5, 2, 4, 8, 0.25].map((h, i) => row(tasks.id, { [titleOf(tasks)]: `T${i}`, Hours: h })));
    const p1 = await row(projects.id, { [titleOf(projects)]: "P1", Tasks: t.slice(0, 2) });
    const p2 = await row(projects.id, { [titleOf(projects)]: "P2", Tasks: t.slice(2) });
    await row(clients.id, { [titleOf(clients)]: "Client", Projects: [p1, p2] });
    const client = (await values(clients.id)).Client!;
    expect(client.Hours).toEqual({ kind: "number", value: 1.5 + 2 + 4 + 8 + 0.25 });
    expect(client.Average).toEqual({ kind: "number", value: (3.5 + 12.25) / 2 });
  });

  it("refuses a loop of rollups and listing a rollup's original values, naming the properties", async () => {
    const { c, database, ok, property } = await setup();
    const [a, b] = [await database("A"), await database("B")];
    const link = (await c.post(`/api/databases/${a.id}/properties`, { name: "Link", type: "relation", config: { databaseId: b.id }, twoWay: true })).json().property;
    const back = (await c.get(`/api/databases/${b.id}`)).json().database.properties.find((p: { type: string }) => p.type === "relation");
    const bTitle = (await c.get(`/api/databases/${b.id}`)).json().database.properties.find((p: { type: string }) => p.type === "title");
    const first = await ok(a.id, "First", "rollup", { relationPropertyId: link.id, targetPropertyId: bTitle.id, rollupFunction: "count_all" });
    const second = await ok(b.id, "Second", "rollup", { relationPropertyId: back.id, targetPropertyId: first.id, rollupFunction: "sum" });
    const loop = await c.patch(`/api/databases/${a.id}/properties/${first.id}`, { config: { relationPropertyId: link.id, targetPropertyId: second.id, rollupFunction: "sum" } });
    expect(loop.statusCode).toBe(400);
    expect(loop.json().message).toContain("“First”");
    expect(loop.json().message).toContain("“Second”");
    const list = await property(b.id, "Listed", "rollup", { relationPropertyId: back.id, targetPropertyId: first.id, rollupFunction: "show_original" });
    expect(list.res.statusCode).toBe(400);
  });

  it("filters the related rows, takes the latest or earliest value and lists distinct values", async () => {
    const { c, database, ok, property, row, values } = await setup();
    const [projects, tasks] = [await database("Projects"), await database("Tasks")];
    const status = await ok(tasks.id, "Status", "select", { options: [{ id: "open", name: "Open", color: "gray" }, { id: "done", name: "Done", color: "green" }] });
    const hours = await ok(tasks.id, "Hours", "number");
    const due = await ok(tasks.id, "Due", "date");
    const note = await ok(tasks.id, "Note", "text");
    const big = await ok(tasks.id, "Big", "formula", { expression: 'prop("Hours") >= 4' });
    const rel = await ok(projects.id, "Tasks", "relation", { databaseId: tasks.id });
    const done = { propertyId: status.id, operator: "is", value: "done" };
    await ok(projects.id, "Done count", "rollup", { relationPropertyId: rel.id, targetPropertyId: hours.id, rollupFunction: "count_all", rollupFilter: done });
    await ok(projects.id, "Big done hours", "rollup", { relationPropertyId: rel.id, targetPropertyId: hours.id, rollupFunction: "sum",
      rollupFilter: { mode: "and", children: [done, { propertyId: big.id, operator: "checked" }] } });
    await ok(projects.id, "Latest note", "rollup", { relationPropertyId: rel.id, targetPropertyId: note.id, rollupFunction: "latest_value", rollupDateProperty: due.id });
    await ok(projects.id, "First note", "rollup", { relationPropertyId: rel.id, targetPropertyId: note.id, rollupFunction: "earliest_value", rollupDateProperty: due.id });
    await ok(projects.id, "Statuses", "rollup", { relationPropertyId: rel.id, targetPropertyId: status.id, rollupFunction: "unique_values" });
    expect((await property(projects.id, "No date", "rollup", { relationPropertyId: rel.id, targetPropertyId: note.id, rollupFunction: "latest_value" })).res.statusCode).toBe(400);
    expect((await property(projects.id, "Bad filter", "rollup", { relationPropertyId: rel.id, targetPropertyId: note.id, rollupFunction: "count_all", rollupFilter: { propertyId: "missing", operator: "is_empty" } })).res.statusCode).toBe(400);
    const t = [];
    for (const [i, [s, h, d, n]] of ([["done", 5, "2030-01-03", "c"], ["open", 9, "2030-01-09", "late"], ["done", 1, "2030-01-01", "a"], ["done", 6, null, "x"]] as const).entries()) {
      t.push(await row(tasks.id, { [titleOf(tasks)]: `T${i}`, Status: s, Hours: h, Due: d ? { start: d } : null, Note: n }));
    }
    await row(projects.id, { [titleOf(projects)]: "P", Tasks: t });
    const p = (await values(projects.id)).P!;
    expect(p["Done count"]).toEqual({ kind: "count", value: 3 });
    expect(p["Big done hours"]).toEqual({ kind: "number", value: 11 });
    expect(p["Latest note"]).toEqual({ kind: "list", values: ["late"] });
    expect(p["First note"]).toEqual({ kind: "list", values: ["a"] });
    expect(p.Statuses).toEqual({ kind: "list", values: ["done", "open"] });

    // A property a rollup filters on or orders by cannot be deleted while it does.
    const del = await c.delete(`/api/databases/${tasks.id}/properties/${due.id}?guard=removal&confirm=true`);
    expect(del.statusCode, del.body).toBe(409);
    expect(del.json().message).toContain("Latest note");
    expect((await c.delete(`/api/databases/${tasks.id}/properties/${status.id}?guard=removal&confirm=true`)).statusCode).toBe(409);
  });
});

describe("formula additions", () => {
  const run = (src: string, props: Record<string, FValue> = {}) =>
    toFormulaResult(evaluateFormula(parseFormula(src), (name) => {
      if (!(name in props)) throw new FormulaError(`Unknown ${name}`);
      return props[name]!;
    }));

  it("coalesces, falls back and divides safely", () => {
    expect(run('coalesce(prop("A"), prop("B"), 0)', { A: null, B: "" })).toEqual({ kind: "number", value: 0 });
    expect(run('coalesce(prop("A"), prop("B"), 0)', { A: null, B: 7 })).toEqual({ kind: "number", value: 7 });
    expect(run("coalesce(\"\", [])")).toBeNull();
    expect(run('ifEmpty(prop("A"), "none")', { A: null })).toEqual({ kind: "text", value: "none" });
    expect(run('ifEmpty(prop("A"), "none")', { A: 0 })).toEqual({ kind: "number", value: 0 });
    expect(run("divide(1, 0)")).toBeNull();
    expect(run('divide(1, prop("A"))', { A: null })).toBeNull();
    expect(run("divide(1, 4)")).toEqual({ kind: "number", value: 0.25 });
    expect(() => run("1 / 0")).toThrow(FormulaError);
  });

  it("names the property in type errors on direct reads", () => {
    expect(() => run('prop("Due") * 2', { Due: "text" })).toThrow(/Due/);
    expect(() => run('abs(prop("Label"))', { Label: "x" })).toThrow(/Label/);
    // Not on computed arguments.
    expect(() => run('abs(concat(prop("Label"), "y"))', { Label: "x" })).not.toThrow(/Label/);
  });
});

describe("formula format", () => {
  it("stores the 0-1 percentage format", async () => {
    const { database, ok } = await setup();
    const d = await database("Ratios");
    const prop = await ok(d.id, "Ratio", "formula", { expression: "0.25", formulaFormat: "percent_ratio" });
    expect(prop.config.formulaFormat).toBe("percent_ratio");
  });
});

