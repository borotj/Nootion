// "immich" plugin, server side: photos of an Immich library shown by reference. Each person keeps their own API key;
// a block names a photo and a signature, and the server reads the picture with the key of who picked it.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const IMAGE_TYPES = new Set(["image/jpeg", "image/webp", "image/png", "image/gif", "image/avif"]);
const MAX_BYTES = 20 * 1024 * 1024;
const PAGE_SIZE = 60;

export function activate(nootion) {
  const address = String(nootion.settings.url ?? "")
    .trim()
    .replace(/\/+$/, "")
    .replace(/\/api$/, "");
  const secret = signingSecret(nootion.dataDir);
  const say = (en, fr) => (nootion.locale() === "fr" ? fr : en);
  const fail = (status, code, en, fr) => new nootion.HttpError(status, code, say(en, fr));

  /** A key is only ever sent to the address it was given for. */
  function keyOf(userId) {
    const saved = nootion.userSecrets.get(userId);
    return address && saved?.url === address ? saved.key : null;
  }

  function requireKey(userId) {
    const key = keyOf(userId);
    if (!key) throw fail(409, "immich_not_connected", "Connect your Immich API key first.", "Connectez d'abord votre clé d'API Immich.");
    return key;
  }

  /** A request to Immich. The address is the administrator's: it may be on the local network. */
  async function immich(key, apiPath, body) {
    let res;
    try {
      res = await nootion.net.request(`${address}/api${apiPath}`, {
        method: body ? "POST" : "GET",
        headers: { "x-api-key": key, accept: "*/*", ...(body ? { "content-type": "application/json" } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        allowPrivate: true,
        timeoutMs: 15_000,
        maxBytes: MAX_BYTES,
      });
    } catch {
      throw fail(502, "immich_unreachable", "Immich can't be reached.", "Immich est injoignable.");
    }
    if (res.status === 401) throw fail(400, "immich_bad_key", "Immich refuses this API key.", "Immich refuse cette clé d'API.");
    if (res.status === 403)
      throw fail(400, "immich_forbidden", "This API key lacks a permission.", "Il manque une permission à cette clé d'API.");
    if (res.status === 400 || res.status === 404) throw fail(404, "immich_missing", "Photo not found in Immich.", "Photo introuvable dans Immich.");
    if (!res.ok) throw fail(502, "immich_error", "Immich answered with an error.", "Immich a répondu par une erreur.");
    return res;
  }

  const json = async (key, apiPath, body) => JSON.parse((await immich(key, apiPath, body)).body.toString("utf8"));

  async function picture(key, assetId, size) {
    const res = await immich(key, `/assets/${assetId}/thumbnail?size=${size}`);
    const type = String(res.headers["content-type"] ?? "").split(";")[0];
    if (!IMAGE_TYPES.has(type)) throw fail(502, "immich_error", "Immich didn't send a picture.", "Immich n'a pas envoyé d'image.");
    return nootion.binary(res.body, type);
  }

  const id = (value) => {
    if (typeof value !== "string" || !UUID.test(value)) throw fail(400, "bad_id", "Invalid identifier.", "Identifiant invalide.");
    return value;
  };
  const photo = (a) => ({ id: a.id, name: a.originalFileName ?? "", date: a.localDateTime ?? null });
  const sign = (userId, assetId) => createHmac("sha256", secret).update(`${userId}:${assetId}`).digest("base64url");
  const status = (userId) => ({ configured: !!address, connected: !!keyOf(userId) });

  nootion.route("GET", "/status", ({ user }) => status(user.id));

  nootion.route("POST", "/key", async ({ user, body }) => {
    if (!address) throw fail(400, "immich_not_configured", "The Immich address isn't set.", "L'adresse d'Immich n'est pas indiquée.");
    const key = String(body?.key ?? "").trim();
    if (!key) throw fail(400, "immich_bad_key", "Immich refuses this API key.", "Immich refuse cette clé d'API.");
    // Refuses a wrong key, and one lacking a permission, before keeping it (asset.view needs a photo to try on).
    const { assets } = await json(key, "/search/metadata", { type: "IMAGE", size: 1 });
    await json(key, "/albums");
    if (assets.items[0]) await picture(key, assets.items[0].id, "thumbnail");
    // A new "grant" at each connection: what whole albums opened before a disconnection stays closed.
    nootion.userSecrets.set(user.id, { key, url: address, grant: randomBytes(12).toString("hex") });
    return status(user.id);
  });

  nootion.route("DELETE", "/key", ({ user }) => {
    nootion.userSecrets.delete(user.id);
    return status(user.id);
  });

  nootion.route("GET", "/albums", async ({ user }) => {
    const albums = await json(requireKey(user.id), "/albums");
    return { albums: albums.map((a) => ({ id: a.id, name: a.albumName, count: a.assetCount })) };
  });

  /** One page of photos, newest first: of an album, or of the whole library. */
  async function listPhotos(key, { album, before, page }) {
    const search = { type: "IMAGE", order: "desc", size: PAGE_SIZE, page: Math.max(1, Math.trunc(Number(page)) || 1) };
    if (album) search.albumIds = [id(album)];
    if (/^\d{4}-\d{2}-\d{2}$/.test(before ?? "")) search.takenBefore = `${before}T23:59:59.999Z`;
    const { assets } = await json(key, "/search/metadata", search);
    return { photos: assets.items.map(photo), nextPage: assets.nextPage ? Number(assets.nextPage) : null };
  }

  nootion.route("GET", "/photos", ({ user, query }) => listPhotos(requireKey(user.id), query));

  /** The key of who signed `value`, when the signature holds and their account may still use it. */
  async function signerKey(userId, value, signature) {
    const missing = () => fail(404, "immich_missing", "Photo not found in Immich.", "Photo introuvable dans Immich.");
    const expected = Buffer.from(sign(userId, value));
    const given = Buffer.from(signature);
    const key = expected.length === given.length && timingSafeEqual(expected, given) ? keyOf(userId) : null;
    if (!key) throw missing();
    // Refused for a deactivated account (and a guest while guests are turned off): their key is no longer used.
    await nootion.request(userId, "GET", "/auth/me").catch(() => {
      throw missing();
    });
    return key;
  }

  // A whole album, or the whole library ("all"): the page names it, and reads it a page at a time. As it opens much
  // more than picked photos, its signatures hold the page (only who can see it may use them) and the connection.
  const grantOf = (userId) => nootion.userSecrets.get(userId)?.grant;
  const setValue = (userId, pageId, set) => `set:${pageId}:${set}:${grantOf(userId)}`;
  const sharedValue = (userId, pageId, assetId) => `shared:${pageId}:${assetId}:${grantOf(userId)}`;
  function requireReader(user, pageId) {
    if (!nootion.pages.role(user.id, pageId)) throw fail(404, "immich_missing", "Photo not found in Immich.", "Photo introuvable dans Immich.");
  }

  nootion.route("POST", "/pick-set", async ({ user, body }) => {
    const key = requireKey(user.id);
    const pageId = id(body?.pageId);
    requireReader(user, pageId);
    let set = "all";
    if (body?.album) {
      set = id(body.album);
      if (!(await json(key, "/albums")).some((a) => a.id === set)) throw fail(404, "immich_missing", "Album not found.", "Album introuvable.");
    }
    return { set: { id: set, by: user.id, page: pageId, sig: sign(user.id, setValue(user.id, pageId, set)) } };
  });

  nootion.route("GET", "/set/:userId/:pageId/:set/:sig", async ({ user, params, query }) => {
    requireReader(user, params.pageId);
    const key = await signerKey(params.userId, setValue(params.userId, params.pageId, params.set), params.sig);
    const { photos, nextPage } = await listPhotos(key, { album: params.set === "all" ? null : params.set, page: query.page });
    const shared = (p) => ({ ...p, by: params.userId, page: params.pageId, sig: sign(params.userId, sharedValue(params.userId, params.pageId, p.id)) });
    return { photos: photos.map(shared), nextPage };
  });

  nootion.route("GET", "/shared/:userId/:pageId/:assetId/:sig", async ({ user, params, query }) => {
    requireReader(user, params.pageId);
    const key = await signerKey(params.userId, sharedValue(params.userId, params.pageId, params.assetId), params.sig);
    return picture(key, params.assetId, query.size === "thumbnail" ? "thumbnail" : "preview");
  });

  nootion.route("GET", "/thumb/:assetId", ({ user, params }) => picture(requireKey(user.id), id(params.assetId), "thumbnail"));

  nootion.route("POST", "/pick", async ({ user, body }) => {
    const key = requireKey(user.id);
    const ids = Array.isArray(body?.ids) ? body.ids.map(id) : [];
    const photos = [];
    // A few at a time, so that a large choice neither takes forever nor floods Immich.
    for (let i = 0; i < ids.length; i += 6) {
      const assets = await Promise.all(ids.slice(i, i + 6).map((assetId) => json(key, `/assets/${assetId}`)));
      for (const asset of assets) {
        if (asset.type !== "IMAGE") throw fail(400, "immich_not_a_photo", "Only photos can be added.", "Seules les photos peuvent être ajoutées.");
        photos.push({ ...photo(asset), by: user.id, sig: sign(user.id, asset.id) });
      }
    }
    return { photos };
  });

  // For anyone signed in who has the signature, which the page holds.
  nootion.route("GET", "/photo/:userId/:assetId/:sig", async ({ params, query }) => {
    const key = await signerKey(params.userId, params.assetId, params.sig);
    return picture(key, params.assetId, query.size === "thumbnail" ? "thumbnail" : "preview");
  });

  nootion.connectedAccount({
    describe: (userId) => (keyOf(userId) ? address : null),
    disconnect: (userId) => nootion.userSecrets.delete(userId),
  });
}

/** The key that signs the references kept in pages: made once, kept with the plugin's data (and in backups). */
function signingSecret(dir) {
  const file = path.join(dir, "signing-key");
  try {
    fs.writeFileSync(file, randomBytes(32).toString("hex"), { flag: "wx", mode: 0o600 });
  } catch (e) {
    if (e.code !== "EEXIST") throw e;
  }
  return fs.readFileSync(file, "utf8");
}
