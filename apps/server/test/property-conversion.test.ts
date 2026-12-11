import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { openDb } from "../src/db/index.js";
import { pages } from "../src/db/schema.js";
import { makeApp, setupAdmin } from "./helpers.js";

type Cell = Record<string, unknown>;

async function setup() {
  const app = await makeApp();
  const c = await setupAdmin(app);
  const ws = await c.personalWorkspace();
  const database = async (title: string) => (await c.post("/api/databases", { workspaceId: ws, parentId: null, title })).json().database;
  const property = async (db: string, name: string, type: string, config: Cell = {}) => {
    const res = await c.post(`/api/databases/${db}/properties`, { name, type, config });
    expect(res.statusCode, res.body).toBe(200);
    return res.json().property as { id: string; type: string; config: { options?: { id: string; name: string; color: string }[] } };
  };
  const row = async (db: string, values: Cell) => (await c.post(`/api/databases/${db}/rows`, { values })).json().row.id as string;
  const read = async (db: string) => (await c.get(`/api/databases/${db}`)).json().database as { properties: { id: string; name: string; type: string; config: { options?: { id: string; name: string; color: string }[] } }[]; rows: { id: string; title: string; values: Cell }[]; views: { id: string; config: Cell }[] };
  const convert = (db: string, prop: string, body: Cell, preview = false) => c.post(`/api/databases/${db}/properties/${prop}/convert${preview ? "/preview" : ""}`, body);
  return { c, database, property, row, read, convert };
}

const SPELLINGS = ["r", "red", "rouge", "g", "green", "vert", "b", "blue", "navy", "gold", "teal", "violet"];
const MAPPING = { r: "Red", red: "Red", rouge: "Red", g: "Green", green: "Green", vert: "Green", b: "Blue", blue: "Blue", navy: "Blue", gold: "Gold" };

describe("property type conversion", () => {
  it("previews, converts with a mapping, then restores the exact previous cells", async () => {
    const { c, database, property, row, read, convert } = await setup();
    const db = await database("Synthetic items");
    const color = await property(db.id, "Color", "text");
    for (let i = 0; i < 300; i++) await row(db.id, { Color: i % 25 === 0 ? "" : ` ${SPELLINGS[i % 12]!.toUpperCase()} ` });
    const before = (await read(db.id)).rows.map((r) => [r.id, r.values[color.id] ?? null]);

    const preview = await convert(db.id, color.id, { type: "select", mapping: MAPPING }, true);
    expect(preview.statusCode, preview.body).toBe(200);
    const report = preview.json();
    expect(report).toMatchObject({ dryRun: true, from: "text", to: "select", resultingOptions: 6, blocked: null });
    expect(report.targets.map((t: { value: string }) => t.value).sort()).toEqual(["Blue", "Gold", "Green", "Red"]);
    expect(report.unmatched.map((u: { value: string }) => u.value.toLowerCase()).sort()).toEqual(["teal", "violet"]);
    // A merge no row uses is not held back.
    expect((await read(db.id)).properties.find((p) => p.id === color.id)!.type).toBe("text");

    const applied = await convert(db.id, color.id, { type: "select", mapping: MAPPING });
    expect(applied.statusCode, applied.body).toBe(200);
    expect(applied.json().snapshotId).toBeTruthy();
    const after = await read(db.id);
    const prop = after.properties.find((p) => p.id === color.id)!;
    expect(prop.type).toBe("select");
    expect(prop.config.options!.map((o) => o.name.toLowerCase()).sort()).toEqual(["blue", "gold", "green", "red", "teal", "violet"]);
    const name = new Map(prop.config.options!.map((o) => [o.id, o.name]));
    const spelled = new Map(before.map(([id, v]) => [id as string, (v as string | null)?.trim().toLowerCase() ?? null]));
    for (const r of after.rows) {
      const word = spelled.get(r.id);
      const got = r.values[color.id] ? name.get(r.values[color.id] as string) : null;
      if (!word) expect(got).toBeNull();
      else expect(got!.toLowerCase()).toBe(((MAPPING as Record<string, string>)[word] ?? word).toLowerCase());
    }

    const restored = await c.post(`/api/databases/${db.id}/properties/${color.id}/restore`, {});
    expect(restored.statusCode, restored.body).toBe(200);
    const back = await read(db.id);
    expect(back.properties.find((p) => p.id === color.id)!.type).toBe("text");
    expect(back.rows.map((r) => [r.id, r.values[color.id] ?? null])).toEqual(before);
    expect((await c.post(`/api/databases/${db.id}/properties/${color.id}/restore`, {})).statusCode).toBe(404);
  });

  it("refuses conversions that are not offered, and clears or refuses unmatched values on request", async () => {
    const { database, property, row, read, convert } = await setup();
    const db = await database("Synthetic notes");
    const text = await property(db.id, "Label", "text");
    const date = await property(db.id, "When", "date");
    await row(db.id, { Label: "10", When: { start: "2030-01-01" } });
    await row(db.id, { Label: "twelve" });
    await row(db.id, { Label: "7,5" });
    const unsupported = await convert(db.id, date.id, { type: "text" });
    expect(unsupported.statusCode).toBe(400);
    expect(unsupported.json().message).toContain("Allowed:");
    // Text to number: the word with no number stops the conversion by default.
    const refused = await convert(db.id, text.id, { type: "number" });
    expect(refused.statusCode).toBe(409);
    expect(refused.json().message).toContain("twelve");
    expect((await convert(db.id, text.id, { type: "number", unmatched: "keep_as_option" })).statusCode).toBe(400);
    expect((await convert(db.id, text.id, { type: "number", unmatched: "clear" })).statusCode).toBe(409);
    const mapped = await convert(db.id, text.id, { type: "number", mapping: { twelve: 12 }, unmatched: "clear" });
    expect(mapped.statusCode, mapped.body).toBe(200);
    const rows = (await read(db.id)).rows;
    expect(rows.map((r) => r.values[text.id]).sort()).toEqual([10, 12, 7.5]);
    // Number to text and back.
    expect((await convert(db.id, text.id, { type: "text" })).statusCode).toBe(200);
    expect((await read(db.id)).rows.map((r) => r.values[text.id]).sort()).toEqual(["10", "12", "7.5"]);
  });

  it("moves between select and multi-select, adapting view conditions and warning about lost options", async () => {
    const { c, database, property, row, read, convert } = await setup();
    const db = await database("Synthetic tags");
    const options = [{ id: "a", name: "A", color: "red" }, { id: "b", name: "B", color: "blue" }];
    const tag = await property(db.id, "Tag", "select", { options });
    await row(db.id, { Tag: "a" });
    await row(db.id, { Tag: "b" });
    const view = (await read(db.id)).views[0]!;
    const patched = await c.patch(`/api/databases/${db.id}/views/${view.id}`, { config: { filters: [{ propertyId: tag.id, operator: "is", value: "a" }] } });
    expect(patched.statusCode, patched.body).toBe(200);

    const stopped = await convert(db.id, tag.id, { type: "multi_select" });
    expect(stopped.statusCode).toBe(409);
    expect(stopped.json().message).toContain("confirm");
    const done = await convert(db.id, tag.id, { type: "multi_select", confirm: true });
    expect(done.statusCode, done.body).toBe(200);
    const multi = await read(db.id);
    expect(multi.rows.map((r) => r.values[tag.id]).sort()).toEqual([["a"], ["b"]]);
    expect(multi.views.find((v) => v.id === view.id)!.config.filters).toEqual([{ propertyId: tag.id, operator: "contains", value: "a" }]);

    // Several options become one only with a confirmation, keeping the first.
    const first = multi.rows[0]!.id;
    expect((await c.patch(`/api/databases/${db.id}/rows/${first}`, { values: { [tag.id]: ["a", "b"] } })).statusCode).toBe(200);
    expect((await convert(db.id, tag.id, { type: "select" }, true)).json()).toMatchObject({ lossyRows: 1, blocked: expect.stringContaining("confirm") });
    expect((await convert(db.id, tag.id, { type: "select", confirm: true })).statusCode).toBe(200);
    expect((await read(db.id)).views.find((v) => v.id === view.id)!.config.filters).toEqual([{ propertyId: tag.id, operator: "is", value: "a" }]);
    // Restoring brings the multi-select back, view included.
    expect((await c.post(`/api/databases/${db.id}/properties/${tag.id}/restore`, {})).statusCode).toBe(200);
    const restored = await read(db.id);
    expect(restored.properties.find((p) => p.id === tag.id)!.type).toBe("multi_select");
    expect(restored.views.find((v) => v.id === view.id)!.config.filters).toEqual([{ propertyId: tag.id, operator: "contains", value: "a" }]);
  });

  it("refuses while a formula or rollup reads the property, and a stale or filled-in restore", async () => {
    const { c, database, property, row, read, convert } = await setup();
    const db = await database("Synthetic scores");
    const score = await property(db.id, "Score", "text");
    await property(db.id, "Double", "formula", { expression: 'prop("Score") + "!"' });
    await row(db.id, { Score: "1" });
    const used = await convert(db.id, score.id, { type: "number" });
    expect(used.statusCode).toBe(409);
        expect(used.json().message).toContain('formula "Double"');
    expect((await convert(db.id, score.id, { type: "number" }, true)).json().dependents).toHaveLength(1);

    const other = await database("Synthetic other");
    const kind = await property(other.id, "Kind", "text");
    await row(other.id, { Kind: "x" });
    expect((await convert(other.id, kind.id, { type: "select" })).statusCode).toBe(200);
    const late = await row(other.id, { Kind: (await read(other.id)).properties.find((p) => p.id === kind.id)!.config.options![0]!.id });
    const filled = await c.post(`/api/databases/${other.id}/properties/${kind.id}/restore`, {});
    expect(filled.statusCode).toBe(409);
    expect(filled.json().message).toContain("filled in after the conversion");
    expect((await c.post(`/api/databases/${other.id}/properties/${kind.id}/restore`, { confirm: true })).statusCode).toBe(200);
    expect((await read(other.id)).rows.find((r) => r.id === late)!.values[kind.id] ?? null).toBeNull();
    // After another conversion whose options are then edited, the snapshot is stale.
    expect((await convert(other.id, kind.id, { type: "select" })).statusCode).toBe(200);
    const props = await read(other.id);
    const current = props.properties.find((p) => p.id === kind.id)!;
    expect((await c.patch(`/api/databases/${other.id}/properties/${kind.id}`, { config: { options: [...current.config.options!, { id: "z", name: "Z", color: "red" }] } })).statusCode).toBe(200);
    expect((await c.post(`/api/databases/${other.id}/properties/${kind.id}/restore`, {})).json().message).toContain("no longer");
  });

  it("keeps the last five snapshots of a property", async () => {
    const { c, database, property, row, convert } = await setup();
    const db = await database("Synthetic cycles");
    const p = await property(db.id, "Value", "text");
    await row(db.id, { Value: "1" });
    for (let i = 0; i < 6; i++) {
      expect((await convert(db.id, p.id, { type: i % 2 === 0 ? "number" : "text" })).statusCode).toBe(200);
    }
    // Six conversions made, five kept: five restores work, the sixth finds none.
    for (let i = 0; i < 5; i++) {
      const res = await c.post(`/api/databases/${db.id}/properties/${p.id}/restore`, {});
      expect(res.statusCode, res.body).toBe(200);
    }
    expect((await c.post(`/api/databases/${db.id}/properties/${p.id}/restore`, {})).statusCode).toBe(404);
  });
});

describe("merging select options", () => {
  it("moves every cell to the target, drops the merged options and follows the views", async () => {
    const { c, database, property, row, read } = await setup();
    const db = await database("Synthetic states");
    const options = [{ id: "a", name: "Alpha", color: "red" }, { id: "b", name: "Beta", color: "blue" }, { id: "c", name: "Gamma", color: "green" }];
    const state = await property(db.id, "State", "select", { options });
    const many = await property(db.id, "Tags", "multi_select", { options });
    const x = await row(db.id, { State: "b", Tags: ["a", "b"] });
    await row(db.id, { State: "a", Tags: ["c"] });
    await row(db.id, { State: "c" });
    const view = (await read(db.id)).views[0]!;
    await c.patch(`/api/databases/${db.id}/views/${view.id}`, { config: { filterGroup: { mode: "and", children: [{ propertyId: state.id, operator: "is", value: "b" }] }, groupBy: state.id, collapsedGroups: ["b", "c"] } });

    const merged = await c.post(`/api/databases/${db.id}/properties/${state.id}/merge-options`, { from: ["b"], into: "a" });
    expect(merged.statusCode, merged.body).toBe(200);
    expect(merged.json()).toMatchObject({ rows: 1, merged: ["b"], into: "a" });
    const after = await read(db.id);
    expect(after.properties.find((p) => p.id === state.id)!.config.options).toEqual([options[0], options[2]]);
    expect(after.rows.map((r) => r.values[state.id] ?? null).sort()).toEqual(["a", "a", "c"]);
    expect(after.views.find((v) => v.id === view.id)!.config).toMatchObject({ filterGroup: { children: [{ value: "a" }] }, collapsedGroups: ["a", "c"] });

    // A multi-select cell holding both ends with the target once.
    expect((await c.post(`/api/databases/${db.id}/properties/${many.id}/merge-options`, { from: ["b"], into: "a" })).statusCode).toBe(200);
    expect((await read(db.id)).rows.find((r) => r.id === x)!.values[many.id]).toEqual(["a"]);

    expect((await c.post(`/api/databases/${db.id}/properties/${state.id}/merge-options`, { from: ["a"], into: "a" })).statusCode).toBe(400);
    expect((await c.post(`/api/databases/${db.id}/properties/${state.id}/merge-options`, { from: ["nope"], into: "a" })).statusCode).toBe(400);
  });

  it("takes options by id or by name, ignoring case and accents, and refuses unknown or ambiguous names", async () => {
    const { c, database, property, row, read } = await setup();
    const db = await database("Synthetic sizes");
    const options = [{ id: "s", name: "S", color: "red" }, { id: "small", name: "Small", color: "blue" }, { id: "xl", name: "Très grand", color: "green" }, { id: "xl2", name: "Extra", color: "gray" }, { id: "x3", name: "extra", color: "gray" }];
    const size = await property(db.id, "Size", "select", { options });
    await row(db.id, { Size: "s" });
    await row(db.id, { Size: "xl" });
    const merge = (from: string[], into: string) => c.post(`/api/databases/${db.id}/properties/${size.id}/merge-options`, { from, into });

    const unknown = await merge(["nope"], "Small");
    expect(unknown.statusCode).toBe(400);
    expect(unknown.json().message).toContain('"nope"');
    expect(unknown.json().message).toContain('"Small" (small)');
    const ambiguous = await merge(["EXTRA"], "Small");
    expect(ambiguous.statusCode).toBe(400);
    expect(ambiguous.json().message).toContain("xl2");

    const byName = await merge(["s"], "SMALL");
    expect(byName.statusCode, byName.body).toBe(200);
    expect(byName.json()).toMatchObject({ merged: ["s"], into: "small", rows: 1 });
    const mixed = await merge(["tres GRAND"], "small");
    expect(mixed.statusCode, mixed.body).toBe(200);
    const after = await read(db.id);
    expect(after.rows.map((r) => r.values[size.id])).toEqual(["small", "small"]);
    expect(after.properties.find((p) => p.id === size.id)!.config.options!.map((o) => o.id)).toEqual(["small", "xl2", "x3"]);
  });

  it("is refused by name too while a rollup reads the property and rows use a merged option", async () => {
    const { c, database, property, row } = await setup();
    const [tasks, projects] = [await database("Synthetic tasks"), await database("Synthetic projects")];
    const flag = await property(tasks.id, "Flag", "select", { options: [{ id: "a", name: "Alpha", color: "red" }, { id: "b", name: "Beta", color: "blue" }] });
    const link = await property(projects.id, "Tasks", "relation", { databaseId: tasks.id });
    await property(projects.id, "Flags", "rollup", { relationPropertyId: link.id, targetPropertyId: flag.id, rollupFunction: "unique_values" });
    await row(tasks.id, { Flag: "b" });
    const res = await c.post(`/api/databases/${tasks.id}/properties/${flag.id}/merge-options`, { from: ["Beta"], into: "Alpha" });
    expect(res.statusCode, res.body).toBe(409);
    expect(res.json().message).toContain("Flags");
    // A merge no row uses is not held back.
    expect((await c.post(`/api/databases/${tasks.id}/properties/${flag.id}/merge-options`, { from: ["Alpha"], into: "Beta" })).statusCode).toBe(200);
  });

  it("is refused while a formula reads the property and rows use a merged option", async () => {
    const { c, database, property, row } = await setup();
    const db = await database("Synthetic flags");
    const options = [{ id: "a", name: "Alpha", color: "red" }, { id: "b", name: "Beta", color: "blue" }];
    const flag = await property(db.id, "Flag", "select", { options });
    await property(db.id, "Label", "formula", { expression: 'prop("Flag")' });
    await row(db.id, { Flag: "b" });
    const res = await c.post(`/api/databases/${db.id}/properties/${flag.id}/merge-options`, { from: ["b"], into: "a" });
    expect(res.statusCode).toBe(409);
    expect(res.json().message).toContain('formula "Label"');
  });
});

describe("conversion at scale", () => {
  it("converts 10,000 rows in one transaction in under 5 seconds", async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "nootion-test-"));
    const db = openDb(":memory:");
    const app = await buildApp({ db, config: loadConfig({ APP_SECRET: "test-secret-0123456789", APP_URL: "http://localhost:3000", DATA_DIR: dataDir, DEMO_PAGE: "false", UPDATE_CHECK: "false" }) });
    const c = await setupAdmin(app);
    const ws = await c.personalWorkspace();
    const user = await c.id();
    const database = (await c.post("/api/databases", { workspaceId: ws, parentId: null, title: "Synthetic big" })).json().database;
    const prop = (await c.post(`/api/databases/${database.id}/properties`, { name: "Kind", type: "text", config: {} })).json().property;
    db.transaction((tx) => {
      for (let i = 0; i < 10_000; i++) {
        tx.insert(pages).values({ id: randomUUID(), kind: "row", workspaceId: ws, parentId: database.id, title: `Row ${i}`, props: { [prop.id]: `kind ${i % 40}` }, position: i, createdBy: user }).run();
      }
    });
    const start = performance.now();
    const res = await c.post(`/api/databases/${database.id}/properties/${prop.id}/convert`, { type: "select" });
    const took = performance.now() - start;
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().resultingOptions).toBe(40);
    expect(took).toBeLessThan(5000);
  }, 60_000);
});
