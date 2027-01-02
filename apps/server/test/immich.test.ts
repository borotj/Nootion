import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { Client, inviteUser, makeApp, setupAdmin } from "./helpers.js";
import { ALBUM, CAT, DOG, FILM, JPEG, startFakeImmich, type FakeImmich } from "./immich-fake.js";

let app: FastifyInstance;
let immich: FakeImmich;
let boris: Client;
let alice: Client;

beforeEach(async () => {
  immich = await startFakeImmich();
  app = await makeApp();
  boris = await setupAdmin(app);
  alice = await inviteUser(app, boris, { name: "Alice", email: "alice@example.com", password: "alice-password" });
});

afterEach(async () => {
  await app.close();
  await immich.close();
});

const enable = (values: Record<string, unknown>) => boris.patch("/api/admin/plugins/immich", { enabled: true, values });
const api = "/api/plugins/immich";

async function connected() {
  await enable({ url: `${immich.url}/` });
  expect((await boris.post(`${api}/key`, { key: "key-boris" })).statusCode).toBe(200);
}

describe("immich plugin", () => {
  it("is off until the admin turns it on, and asks for the address", async () => {
    expect((await boris.get(`${api}/status`)).statusCode).toBe(404);
    await enable({});
    expect((await boris.get(`${api}/status`)).json()).toEqual({ configured: false, connected: false });
    expect((await boris.post(`${api}/key`, { key: "key-boris" })).statusCode).toBe(400);
  });

  it("keeps each person's own key, encrypted, and refuses a wrong one", async () => {
    await enable({ url: immich.url });
    expect((await boris.get(`${api}/photos`)).statusCode).toBe(409);
    expect((await boris.post(`${api}/key`, { key: "wrong" })).statusCode).toBe(400);
    const res = await boris.post(`${api}/key`, { key: "key-boris" });
    expect(res.json()).toEqual({ configured: true, connected: true });
    expect((await alice.get(`${api}/status`)).json().connected).toBe(false);
    const stored = app.db.$client.prepare("select value from plugin_user_data").all() as { value: string }[];
    expect(stored).toHaveLength(1);
    expect(stored[0]!.value).not.toContain("key-boris");
    await boris.delete(`${api}/key`);
    expect((await boris.get(`${api}/status`)).json().connected).toBe(false);
  });

  it("never sends a key to another address than the one it was given for", async () => {
    await connected();
    const other = await startFakeImmich();
    await enable({ url: other.url });
    expect((await boris.get(`${api}/albums`)).statusCode).toBe(409);
    expect(other.calls).toEqual([]);
    await other.close();
  });

  it("browses albums and photos", async () => {
    await connected();
    expect((await boris.get(`${api}/albums`)).json()).toEqual({ albums: [{ id: ALBUM, name: "Pets", count: 2 }] });
    const res = (await boris.get(`${api}/photos?album=${ALBUM}&before=2026-05-02&page=2`)).json();
    expect(res.photos.map((p: { id: string }) => p.id)).toEqual([CAT, DOG]);
    expect(res.nextPage).toBeNull();
    expect(immich.searches.at(-1)).toMatchObject({ type: "IMAGE", page: 2, albumIds: [ALBUM], takenBefore: "2026-05-02T23:59:59.999Z" });
    const thumb = await boris.get(`${api}/thumb/${CAT}`);
    expect(thumb.headers["content-type"]).toBe("image/jpeg");
    expect(thumb.rawPayload).toEqual(JPEG);
    expect((await alice.get(`${api}/thumb/${CAT}`)).statusCode).toBe(409);
  });

  it("serves a picked photo to signed-in people only, with the picker's key", async () => {
    await connected();
    expect((await boris.post(`${api}/pick`, { ids: [FILM] })).statusCode).toBe(400);
    expect((await boris.post(`${api}/pick`, { ids: ["../users/me"] })).statusCode).toBe(400);
    const [photo] = (await boris.post(`${api}/pick`, { ids: [CAT] })).json().photos;
    const src = `${api}/photo/${photo.by}/${photo.id}/${photo.sig}`;

    // Alice has no key of her own: she sees it through the block.
    const res = await alice.get(src);
    expect(res.statusCode).toBe(200);
    expect(res.rawPayload).toEqual(JPEG);
    expect(immich.calls.at(-1)).toBe(`GET /api/assets/${CAT}/thumbnail?size=preview`);
    await alice.get(`${src}?size=original`);
    expect(immich.calls.at(-1)).toBe(`GET /api/assets/${CAT}/thumbnail?size=preview`);

    const seen = immich.calls.length;
    expect((await new Client(app).get(src)).statusCode).toBe(401);
    expect((await alice.get(`${api}/photo/${photo.by}/${DOG}/${photo.sig}`)).statusCode).toBe(404);
    expect((await alice.get(`${api}/photo/${await alice.id()}/${photo.id}/${photo.sig}`)).statusCode).toBe(404);
    expect(immich.calls.length).toBe(seen);

    immich.assets.delete(CAT);
    expect((await alice.get(src)).statusCode).toBe(404);
    await immich.close();
    expect((await alice.get(src)).statusCode).toBe(502);
  });

  it("stops serving a deactivated person's photos", async () => {
    await enable({ url: immich.url });
    await alice.post(`${api}/key`, { key: "key-alice" });
    const [photo] = (await alice.post(`${api}/pick`, { ids: [CAT] })).json().photos;
    const src = `${api}/photo/${photo.by}/${photo.id}/${photo.sig}`;
    expect((await boris.get(src)).statusCode).toBe(200);
    expect((await boris.patch(`/api/admin/users/${photo.by}`, { disabled: true })).statusCode).toBe(200);
    expect((await boris.get(src)).statusCode).toBe(404);
  });

  it("shows a whole album or library to those who can see the page, page after page", async () => {
    await connected();
    const ws = await boris.personalWorkspace();
    const team = (await boris.post("/api/workspaces", { name: "Maison" })).json().workspace.id;
    const shared = await boris.createPage(team, "Photos");
    const own = await boris.createPage(ws, "Private");
    const pick = (pageId: string, album?: string) => boris.post(`${api}/pick-set`, { pageId, album });
    expect((await pick(shared, DOG)).statusCode).toBe(404);
    const { set } = (await pick(shared, ALBUM)).json();
    const url = (s: typeof set) => `${api}/set/${s.by}/${s.page}/${s.id}/${s.sig}`;
    const res = (await boris.get(`${url(set)}?page=2`)).json();
    expect(immich.searches.at(-1)).toMatchObject({ albumIds: [ALBUM], page: 2, type: "IMAGE" });
    const p = res.photos[0];
    const src = `${api}/shared/${p.by}/${p.page}/${p.id}/${p.sig}`;
    expect((await boris.get(src)).statusCode).toBe(200);
    // A shared link opens the page's photos to those who can see that page only.
    expect((await new Client(app).get(src)).statusCode).toBe(401);
    const mine = (await pick(own)).json().set;
    expect(mine.id).toBe("all");
    expect((await alice.get(url(mine))).statusCode).toBe(404);
    expect((await boris.get(url(mine))).statusCode).toBe(200);
    expect(immich.searches.at(-1)!.albumIds).toBeUndefined();

    // A signature opens its own album, and is no picked photo's.
    expect((await boris.get(url({ ...set, id: "all" }))).statusCode).toBe(404);
    expect((await boris.get(`${api}/photo/${p.by}/${p.id}/${p.sig}`)).statusCode).toBe(404);

    // Disconnecting revokes for good what whole albums opened.
    await boris.delete(`${api}/key`);
    await boris.post(`${api}/key`, { key: "key-boris" });
    expect((await boris.get(url(set))).statusCode).toBe(404);
    expect((await boris.get(src)).statusCode).toBe(404);
  });

  it("signs as many picked photos as asked", async () => {
    const ids = Array.from({ length: 150 }, (_, i) => `00000000-0000-4000-8000-${String(1000 + i).padStart(12, "0")}`);
    for (const id of ids) immich.assets.set(id, { name: "p.jpg", type: "IMAGE" });
    await connected();
    expect((await boris.post(`${api}/pick`, { ids })).json().photos.map((p: { id: string }) => p.id)).toEqual(ids);
  });

  it("copies nothing into Nootion", async () => {
    await connected();
    await boris.post(`${api}/pick`, { ids: [CAT] });
    expect(app.db.$client.prepare("select count(*) as n from attachments").get()).toEqual({ n: 0 });
  });
});
