import { isDeepStrictEqual } from "node:util";
import type { DatabaseProperty } from "@nootion/shared";
import type { ProseMirrorNode } from "./collab.js";
import type { PluginManager } from "./plugins.js";
import { pageBlocks } from "./dashboard-blocks.js";
import { HttpError } from "./http.js";

/** Refuses a map of a database the Map plugin cannot draw: plugin off, or no column it reads coordinates from. */
export function requireMappable(plugins: PluginManager, properties: DatabaseProperty[]) {
  if (!plugins.propertyType("map", "place")) throw new HttpError(409, "plugin_disabled", "The Map plugin is not enabled; an administrator can enable it.");
  const map = plugins.module("map") as { detectColumns: (properties: unknown[], id: string) => { sources: unknown[] } };
  if (!map.detectColumns(properties, "map").sources.length) throw new HttpError(400, "invalid_input", "This database has no column for coordinates.");
}

/** The editor node of the Map plugin's block. */
export const MAP_NODE = "plugin_map__map";

export function mapData(node: ProseMirrorNode): Record<string, unknown> {
  try {
    const data: unknown = JSON.parse(String(node.attrs?.data ?? "{}"));
    return data && typeof data === "object" && !Array.isArray(data) ? (data as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** The map blocks of a page that another content no longer holds as they are. */
export function missingMapBlocks(current: ProseMirrorNode, next: ProseMirrorNode): ProseMirrorNode[] {
  const maps = (doc: ProseMirrorNode) => pageBlocks(doc).filter((b) => b.node.type === MAP_NODE).map((b) => b.node);
  const left = maps(next);
  return maps(current).filter((node) => {
    const i = left.findIndex((other) => isDeepStrictEqual(other.attrs, node.attrs));
    if (i >= 0) left.splice(i, 1);
    return i < 0;
  });
}

/** Refuses a rewrite that would take map blocks out of the page: Markdown cannot write them back. */
export function keepMapBlocks(removed: ProseMirrorNode[]) {
  if (pageBlocks({ type: "doc", content: removed }).some(b => b.node.type === MAP_NODE))
    throw new HttpError(409, "map_block_removal", "This would remove a map block, which Markdown cannot write back. Rewrite another section, or pass removeMapBlocks: true.");
}
