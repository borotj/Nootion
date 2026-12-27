import { expect, it } from "vitest";
import { makeApp, setupAdmin } from "./helpers.js";

it("writes several chosen rows, and says what a form starts with", async () => {
  const app = await makeApp();
  const owner = await setupAdmin(app);
  const ws = (await owner.post("/api/workspaces", { name: "Team" })).json().workspace.id;
  const database = async (title: string) => (await owner.post("/api/databases", { workspaceId: ws, parentId: null, title })).json().database.id as string;
  const events = await database("Events");
  const people = await database("People");
  const linked = (await owner.post(`/api/databases/${events}/properties`, { name: "Who", type: "relation", config: { databaseId: people } })).json().property.id;
  const rows: string[] = [];
  for (const title of ["Ana", "Ben"]) rows.push((await owner.post(`/api/databases/${people}/rows`, { title })).json().row.id);
  const page = await owner.createPage(ws, "Entry");
  const url = `/api/pages/${page}/button-blocks`;
  const who = { id: "who", label: "Who", type: "select", required: true, multiple: true, default: "all", source: { databaseId: events, propertyId: linked } };
  const day = { id: "day", label: "Day", type: "date", default: "today" };
  const body = (fields: object[]) => ({ label: "Add", form: { fields }, steps: [{ type: "add_row", databaseId: events, values: { [linked]: "{{form.Who}}" } }] });

  for (const bad of [{ ...day, default: "all" }, { ...who, multiple: false }, { ...who, default: "today" }, { ...day, multiple: true }, { id: "t", label: "T", type: "select", multiple: true, options: ["a,b"] }])
    expect((await owner.post(url, body([bad]))).statusCode, JSON.stringify(bad)).toBe(400);

  const made = await owner.post(url, body([who, day]));
  expect(made.statusCode, made.body).toBe(200);
  const source = { kind: "block", pageId: page, blockId: made.json().blockId };
  const shown = (await owner.post("/api/buttons/choices", { source })).json().fields;
  expect(shown[0]).toMatchObject({ multiple: true, default: "all" });
  expect(shown[1]).toMatchObject({ default: "today" });

  const run = (value: unknown) => owner.post("/api/buttons/run", { now: "2026-01-02T03:04", source, form: { who: value } });
  expect((await run([])).statusCode).toBe(400);
  expect((await run([rows[0], "nope"])).statusCode).toBe(400);
  const sent = await run(rows);
  expect(sent.statusCode, sent.body).toBe(200);
  const [row] = (await owner.post(`/api/databases/${events}/query`, {})).json().rows;
  expect(row.values[linked]).toEqual(rows);
  await app.close();
});
