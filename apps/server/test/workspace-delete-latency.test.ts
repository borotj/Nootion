import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { pages } from "../src/db/schema.js";
import { Client, makeApp, setupAdmin } from "./helpers.js";

let app: FastifyInstance;
let boris: Client;

beforeEach(async () => {
  app = await makeApp();
  boris = await setupAdmin(app);
});

/** Synthetic pages, inserted in chunks so that the seeding itself stays quick. */
const seedPages = (workspaceId: string, userId: string, total: number) => {
  for (let offset = 0; offset < total; offset += 500) {
    const rows = Array.from({ length: Math.min(500, total - offset) }, (_, i) => ({
      id: randomUUID(),
      workspaceId,
      title: `Synthetic page ${offset + i}`,
      contentText: `Synthetic content ${offset + i}`,
      createdBy: userId,
    }));
    app.db.insert(pages).values(rows).run();
  }
};

/** The longest time a 50 ms timer was late while `work` ran: the time the event loop was blocked. */
const countPages = (workspaceId: string) => app.db.select().from(pages).where(eq(pages.workspaceId, workspaceId)).all().length;

const maxEventLoopLag = async (work: () => Promise<unknown>) => {
  let last = Date.now();
  let worst = 0;
  const timer = setInterval(() => {
    const now = Date.now();
    worst = Math.max(worst, now - last - 50);
    last = now;
  }, 50);
  try {
    await work();
  } finally {
    clearInterval(timer);
  }
  return worst;
};

describe("deleting a large space", () => {
  it("keeps the server responsive while the space is deleted", async () => {
    const created = await boris.post("/api/workspaces", { name: "Synthetic space" });
    const workspaceId = created.json().workspace.id as string;
    seedPages(workspaceId, await boris.id(), 4000);

    let status = 0;
    const lag = await maxEventLoopLag(async () => {
      status = (await boris.delete(`/api/workspaces/${workspaceId}`)).statusCode;
    });

    expect(status).toBe(200);
    expect(countPages(workspaceId)).toBe(0);
    // The route must give the event loop back often enough for other requests to be served.
    expect(lag).toBeLessThan(500);
  }, 120_000);

  it("empties a space whose page count is a multiple of the batch size", async () => {
    const created = await boris.post("/api/workspaces", { name: "Synthetic space" });
    const workspaceId = created.json().workspace.id as string;
    seedPages(workspaceId, await boris.id(), 40);

    const res = await boris.delete(`/api/workspaces/${workspaceId}/content`);

    expect(res.statusCode).toBe(200);
    expect(res.json().deleted).toBe(40);
    expect(countPages(workspaceId)).toBe(0);
  });
});
