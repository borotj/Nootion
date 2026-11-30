import { createHash } from "node:crypto";
import type { ProseMirrorNode } from "./collab.js";
import { HttpError } from "./http.js";

export interface BlockAddress {
  node: ProseMirrorNode;
  path: number[];
}

/** Visit physical content only; synced references are not followed. */
export function pageBlocks(doc: ProseMirrorNode): BlockAddress[] {
  const blocks: BlockAddress[] = [];
  function visit(parent: ProseMirrorNode, path: number[]) {
    for (const [index, node] of (parent.content ?? []).entries()) {
      const next = [...path, index];
      blocks.push({ node, path: next });
      if (node.type !== "syncedBlock") visit(node, next);
    }
  }
  visit(doc, []);
  return blocks;
}

// Yjs may reconstruct attribute maps in a different insertion order after persistence.
// Hash canonical object keys, preserving array order and every actual content value.
export const contentRevision = (doc: ProseMirrorNode) => createHash("sha256").update(JSON.stringify(doc, (_key, value: unknown) =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0))
    : value,
)).digest("hex");
export const conflict = (message: string) => new HttpError(409, "conflict", message);
export const invalid = (message: string) => new HttpError(400, "invalid_input", message);

export function placementIndex(doc: ProseMirrorNode, placement?: { index?: number; expectedRevision?: string; beforeBlockId?: string; afterBlockId?: string }): number {
  const count = doc.content?.length ?? 0;
  if (!placement) return count;
  const { index, expectedRevision, beforeBlockId, afterBlockId } = placement;
  if ([index, beforeBlockId, afterBlockId].filter(x => x !== undefined).length !== 1) throw invalid("Specify exactly one placement index or anchor.");
  if (index !== undefined && !expectedRevision) throw invalid("An index requires the current content revision.");
  if (expectedRevision && expectedRevision !== contentRevision(doc)) throw conflict("Page content changed; list again before inserting.");
  if (index !== undefined) {
    if (index > count) throw invalid("Placement index is out of bounds.");
    return index;
  }
  const matches = pageBlocks(doc).filter(b => b.node.attrs?.blockId === (beforeBlockId ?? afterBlockId));
  if (matches.length !== 1 || matches[0]!.path.length !== 1) throw conflict("Placement anchor is missing, ambiguous or not top-level.");
  return matches[0]!.path[0]! + (afterBlockId ? 1 : 0);
}
