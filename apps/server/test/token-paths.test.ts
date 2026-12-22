import { describe, expect, it } from "vitest";
import { makeApp, setupAdmin } from "./helpers.js";

describe("token rules read the path as the router does", () => {
  it("refuses a route a token can't use, however its address is written", async () => {
    const app = await makeApp();
    const admin = await setupAdmin(app);
    const workspaceId = (await admin.get("/api/workspaces")).json().workspaces[0].id as string;
    const created = (await admin.post("/api/databases", { workspaceId, title: "Demo" })).json();
    const id = (created.database?.id ?? created.page?.id ?? created.id) as string;
    const token = (await admin.post("/api/tokens", { name: "Script", workspaceIds: [workspaceId], readOnly: false, expiresInDays: null })).json().token as string;
    const headers = { authorization: `Bearer ${token}` };
    for (const url of [`/api/databases/${id}/form`, `/api/databases/${id}/%66orm`]) {
      for (const method of ["GET", "PUT"] as const) {
        const res = await app.inject({ method, url, headers, payload: method === "PUT" ? { enabled: true } : undefined });
        expect([url, method, res.statusCode]).toEqual([url, method, 403]);
      }
    }
    await app.close();
  });
});
