import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { makeApp, setupAdmin } from "./helpers.js";

it("keeps a column group on one line on phones when asked", async () => {
  const app = await makeApp();
  const owner = await setupAdmin(app);
  const ws = (await owner.post("/api/workspaces", { name: "Team" })).json().workspace.id;
  const page = await owner.createPage(ws, "Board");
  const url = `/api/pages/${page}/dashboard-layout`;
  const list = async () => (await owner.get(url)).json();
  const group = async () => (await list()).blocks.find((b: { kind: string }) => b.kind === "columns");
  const input = { blockId: randomUUID(), columnIds: [randomUUID(), randomUUID()], keepRow: true, expectedRevision: (await list()).revision };

  expect((await owner.post(url, input)).statusCode).toBe(200);
  expect((await group()).keepRow).toBe(true);
  expect((await owner.post(url, input)).statusCode, "same request again").toBe(200);
  expect((await owner.post(url, { ...input, keepRow: false })).statusCode).toBe(409);

  const resize = async (extra: object) =>
    owner.patch(url, { blockId: input.blockId, columnIds: input.columnIds, widths: null, expectedRevision: (await list()).revision, ...extra });
  expect((await resize({})).statusCode).toBe(200);
  expect((await group()).keepRow).toBe(true);
  expect((await resize({ keepRow: false })).statusCode).toBe(200);
  expect((await group()).keepRow).toBe(false);
  await app.close();
});
