import { beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { Client, makeApp, setupAdmin } from "./helpers.js";

let app: FastifyInstance;
let admin: Client;
let inside: string;
let outside: string;
let headers: Record<string, string>;

beforeEach(async () => {
  app = await makeApp();
  admin = await setupAdmin(app);
  outside = await admin.personalWorkspace();
  inside = (await admin.post("/api/workspaces", { name: "Team" })).json().workspace.id;
  const token = (await admin.post("/api/tokens", { name: "Script", workspaceIds: [inside], readOnly: false, expiresInDays: null })).json().token;
  headers = { authorization: `Bearer ${token}` };
});

const asToken = async (method: "GET" | "POST" | "PUT" | "PATCH", url: string, payload?: object) => app.inject({ method, url, headers, payload });

const firstView = async (id: string) => (await admin.get(`/api/databases/${id}`)).json().database.views[0].id as string;

async function database(workspaceId: string, title: string) {
  const id = (await admin.post("/api/databases", { workspaceId, parentId: null, title })).json().database.id as string;
  const column = async (name: string, type: string) => (await admin.post(`/api/databases/${id}/properties`, { name, type, config: {} })).json().property.id as string;
  return { id, column };
}

/** A number column in a space the token doesn't reach, and the calculation that sums it. */
async function other() {
  const { id, column } = await database(outside, "Elsewhere");
  const amount = await column("Amount", "number");
  await admin.post(`/api/databases/${id}/rows`, { values: { [amount]: 41 } });
  await admin.post(`/api/databases/${id}/rows`, { values: { [amount]: 1 } });
  const view = await firstView(id);
  return `{{calc.${view}.${amount}.sum}}`;
}

const notes = async (databaseId: string, column: string) =>
  ((await admin.post(`/api/databases/${databaseId}/query`, {})).json().rows as { values: Record<string, unknown> }[]).map((r) => r.values[column]);

describe("automations saved with a token", () => {
  it("run within the token's spaces, however they are set off", async () => {
    const calc = await other();
    const { id, column } = await database(inside, "Log");
    const note = await column("Note", "text");
    const res = await asToken("POST", `/api/databases/${id}/automations`, { trigger: { type: "row_added" }, steps: [{ type: "update_row", values: { [note]: `total ${calc}` } }] });
    expect(res.statusCode, res.body).toBe(200);

    // Set off by a person, who reaches both spaces.
    await admin.post(`/api/databases/${id}/rows`, {});
    await app.automations.idle();
    expect(await notes(id, note)).not.toContain("total 42");
    const [run] = (await admin.get(`/api/databases/${id}/automations`)).json().automations[0].runs;
    expect(run.status).toBe("error");

    // Saved again by a person, it runs with their rights.
    const saved = (await admin.get(`/api/databases/${id}/automations`)).json().automations[0];
    await admin.put(`/api/automations/${saved.id}`, { trigger: saved.trigger, steps: saved.steps });
    await admin.post(`/api/databases/${id}/rows`, {});
    await app.automations.idle();
    expect(await notes(id, note)).toContain("total 42");
  });

  it("keep their formulas and calculations on what the token reaches", async () => {
    const { id, column } = await database(inside, "Log");
    const note = await column("Note", "text");
    const view = await firstView(id);
    await asToken("POST", `/api/databases/${id}/automations`, {
      trigger: { type: "row_added" },
      steps: [{ type: "update_row", values: { [note]: `{{= 1 + 1}} / {{calc.${view}.count_all}}` } }],
    });
    await admin.post(`/api/databases/${id}/rows`, {});
    await app.automations.idle();
    expect(await notes(id, note)).toEqual(["2 / 1"]);
  });

  it("cannot gain a webhook, though one a person set up stays", async () => {
    const { id } = await database(inside, "Log");
    const trigger = { type: "row_added" };
    const hook = { type: "webhook", url: "https://example.org/hook" };
    expect((await asToken("POST", `/api/databases/${id}/automations`, { trigger, steps: [hook] })).statusCode).toBe(403);
    const made = (await admin.post(`/api/databases/${id}/automations`, { trigger, steps: [hook] })).json().automation;
    expect((await asToken("PUT", `/api/automations/${made.id}`, { name: "Renamed", trigger, steps: made.steps })).statusCode).toBe(200);
    expect((await asToken("PUT", `/api/automations/${made.id}`, { trigger, steps: [{ ...hook, url: "https://example.org/other" }] })).statusCode).toBe(403);
  });
});

const button = { label: "Send", color: "default", layout: "line", form: null, steps: [{ type: "webhook", url: "https://example.org/hook" }, { type: "open", url: "https://example.org" }] };
const doc = { type: "doc", content: [{ type: "buttonBlock", attrs: { id: "b1", config: button } }] };

const stepsOf = async (pageId: string) => {
  const { content } = (await admin.get(`/api/pages/${pageId}/content`)).json();
  return content.content.filter((n: { type: string }) => n.type === "buttonBlock").flatMap((n: { attrs: { config: { steps: unknown[] } } }) => n.attrs.config.steps);
};

async function pageTemplate() {
  const id = await admin.createPage(inside, "Model");
  expect((await admin.put(`/api/pages/${id}/content`, { content: doc })).statusCode).toBe(200);
  expect((await admin.patch(`/api/pages/${id}`, { template: true })).statusCode).toBe(200);
  return id;
}

describe("templates used with a token", () => {
  it("give buttons only the steps the token may write", async () => {
    const template = await pageTemplate();
    const applied = await admin.createPage(inside, "Applied");
    expect((await asToken("POST", `/api/pages/${applied}/apply-template`, { templateId: template })).statusCode).toBe(200);
    expect(await stepsOf(applied)).toEqual([]);

    const gallery = await asToken("POST", "/api/gallery/use", { id: template, workspaceId: inside });
    expect(gallery.statusCode, gallery.body).toBe(200);
    expect(await stepsOf(gallery.json().pageId)).toEqual([]);

    // A person's copy keeps them.
    const mine = await admin.createPage(inside, "Mine");
    await admin.post(`/api/pages/${mine}/apply-template`, { templateId: template });
    expect(await stepsOf(mine)).toHaveLength(2);
  });

  it("do so for row templates too", async () => {
    const { id } = await database(inside, "Tasks");
    const template = (await admin.post(`/api/databases/${id}/templates`, { title: "Model" })).json().template.id;
    await admin.put(`/api/pages/${template}/content`, { content: doc });
    const res = await asToken("POST", `/api/databases/${id}/rows`, { templateId: template });
    expect(res.statusCode, res.body).toBe(200);
    expect(await stepsOf(res.json().row.id)).toEqual([]);
  });
});

describe("template files and recurring templates set up with a token", () => {
  it("limit the buttons of a server template file", async () => {
    const template = await pageTemplate();
    const shared = await admin.post("/api/admin/gallery/publish", { pageId: template });
    expect(shared.statusCode, shared.body).toBe(200);
    const id = shared.json().template.id;
    const used = await asToken("POST", "/api/gallery/use", { id, workspaceId: inside });
    expect(used.statusCode, used.body).toBe(200);
    expect(await stepsOf(used.json().pageId)).toEqual([]);
  });

  it("limit the buttons of the pages a recurring template makes", async () => {
    const template = await pageTemplate();
    const parent = await admin.createPage(inside, "Reports");
    const rule = { enabled: true, frequency: "daily", interval: 1, weekdays: [], time: "09:00", timeZone: "UTC", startDate: "2026-01-01", parentId: parent, dateProperty: null };
    const res = await asToken("PUT", `/api/pages/${template}/recurrence`, rule);
    expect(res.statusCode, res.body).toBe(200);
    await app.recurrences.tick(new Date(Date.now() + 2 * 86_400_000));
    const pages = (await admin.get(`/api/workspaces/${inside}/pages`)).json().pages as { id: string; parentId: string | null }[];
    const [made] = pages.filter((p) => p.parentId === parent);
    expect(made).toBeDefined();
    expect(await stepsOf(made!.id)).toEqual([]);
  });
});
