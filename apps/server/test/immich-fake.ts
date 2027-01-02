import http from "node:http";
import type { AddressInfo } from "node:net";

/** A tiny stand-in for Immich: API keys, albums, metadata search, assets and their thumbnails. */
export interface FakeImmich {
  url: string;
  /** Requests received, as "METHOD path". */
  calls: string[];
  keys: Set<string>;
  assets: Map<string, { name: string; type: "IMAGE" | "VIDEO" }>;
  /** Bodies of the searches received. */
  searches: Record<string, unknown>[];
  close: () => Promise<void>;
}

export const CAT = "00000000-0000-4000-8000-000000000001";
export const DOG = "00000000-0000-4000-8000-000000000002";
export const FILM = "00000000-0000-4000-8000-000000000003";
export const ALBUM = "00000000-0000-4000-8000-0000000000a1";
export const JPEG = Buffer.from("ffd8ffe000104a46494600010100000100010000ffd9", "hex");

export async function startFakeImmich(picture = JPEG, pictureType = "image/jpeg"): Promise<FakeImmich> {
  const calls: string[] = [];
  const keys = new Set(["key-boris", "key-alice"]);
  const searches: Record<string, unknown>[] = [];
  const assets: FakeImmich["assets"] = new Map([
    [CAT, { name: "cat.jpg", type: "IMAGE" }],
    [DOG, { name: "dog.jpg", type: "IMAGE" }],
    [FILM, { name: "film.mp4", type: "VIDEO" }],
  ]);
  const asset = (id: string) => ({ id, type: assets.get(id)!.type, originalFileName: assets.get(id)!.name, localDateTime: "2026-05-01T10:00:00.000Z" });

  const server = http.createServer((req, res) => {
    const url = new URL(req.url!, "http://fake");
    calls.push(`${req.method} ${url.pathname}${url.search}`);
    const json = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (!keys.has(String(req.headers["x-api-key"]))) return json(401, { message: "Invalid API key" });
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      if (url.pathname === "/api/api-keys/me") return json(200, { name: "Nootion" });
      if (url.pathname === "/api/albums") return json(200, [{ id: ALBUM, albumName: "Pets", assetCount: 2 }]);
      if (url.pathname === "/api/search/metadata") {
        const search = JSON.parse(raw) as { page?: number; size?: number };
        searches.push(search);
        const items = [...assets.keys()].filter((id) => assets.get(id)!.type === "IMAGE").map(asset);
        // Paged only when there is more than one page of photos.
        const size = search.size ?? items.length;
        if (items.length <= size) return json(200, { assets: { items, nextPage: null } });
        const page = search.page ?? 1;
        return json(200, { assets: { items: items.slice((page - 1) * size, page * size), nextPage: page * size < items.length ? String(page + 1) : null } });
      }
      const m = /^\/api\/assets\/([\w-]+)(\/thumbnail)?$/.exec(url.pathname);
      if (!m || !assets.has(m[1]!)) return json(400, { message: "Not found or no asset.read access" });
      if (!m[2]) return json(200, asset(m[1]!));
      res.writeHead(200, { "content-type": pictureType });
      res.end(picture);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    calls,
    keys,
    assets,
    searches,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
