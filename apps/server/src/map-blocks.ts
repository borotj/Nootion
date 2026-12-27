import type { ProseMirrorNode } from "./collab.js";
import { pageBlocks } from "./dashboard-blocks.js";
import { HttpError } from "./http.js";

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

/** Refuses a rewrite that would take map blocks out of the page: Markdown cannot write them back. */
export function keepMapBlocks(removed: ProseMirrorNode[]) {
  if (pageBlocks({ type: "doc", content: removed }).some(b => b.node.type === MAP_NODE))
    throw new HttpError(409, "map_block_removal", "This would remove a map block, which Markdown cannot write back. Rewrite another section, or pass removeMapBlocks: true.");
}
