import type { ProseMirrorNode } from "./collab.js";

/** A node as a text that is the same whatever the order of its keys, to match nodes without comparing each pair. */
export const nodeKey = (node: ProseMirrorNode): string =>
  JSON.stringify(node, (_, value) =>
    value && typeof value === "object" && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1))) : value,
  );

/** Counted keys: `take` uses one up, and says whether there was one. */
export const add = (counts: Map<string, number>, key: string) => counts.set(key, (counts.get(key) ?? 0) + 1);
export function take(counts: Map<string, number>, key: string) {
  const left = counts.get(key);
  if (left) counts.set(key, left - 1);
  return !!left;
}
