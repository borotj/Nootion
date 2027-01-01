import { add, nodeKey, take } from "./node-keys.js";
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
  const left = new Map<string, number>();
  for (const node of maps(next)) add(left, nodeKey({ type: node.type, attrs: node.attrs }));
  return maps(current).filter((node) => !take(left, nodeKey({ type: node.type, attrs: node.attrs })));
}

/** Refuses a rewrite that would take map blocks out of the page: Markdown cannot write them back. */
export function keepMapBlocks(removed: ProseMirrorNode[]) {
  if (pageBlocks({ type: "doc", content: removed }).some(b => b.node.type === MAP_NODE))
    throw new HttpError(409, "map_block_removal", "This would remove or change a map block, which this rewrite cannot write back. Keep it as it is, or pass removeMapBlocks: true.");
}
