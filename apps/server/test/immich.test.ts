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

  it("copies nothing into Nootion", async () => {
    await connected();
    await boris.post(`${api}/pick`, { ids: [CAT] });
    expect(app.db.$client.prepare("select count(*) as n from attachments").get()).toEqual({ n: 0 });
  });
});
