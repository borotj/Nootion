import { randomUUID } from "node:crypto";
import type { ProseMirrorNode } from "./collab.js";
import { conflict, invalid, samePath } from "./dashboard-blocks.js";

/** Pure edits of a page's JSON. Each returns a new document; blocks that are not touched stay the same objects. */

/** Containers whose children are blocks of their own. A toggle's body is its second child. */
const CONTAINERS = new Set(["doc", "columns", "column", "blockquote", "callout", "details", "detailsContent"]);
const HOLDS_BLOCKS = new Set(["doc", "column", "blockquote", "callout", "detailsContent"]);

export interface Position {
  beforePath?: number[];
  afterPath?: number[];
  parentPath?: number[];
}

export function nodeAt(doc: ProseMirrorNode, path: number[]): ProseMirrorNode {
  let node = doc;
  for (const index of path) {
    const next = CONTAINERS.has(node.type) ? node.content?.[index] : undefined;
    if (!next) throw conflict("No block at this address; list the blocks again.");
    node = next;
  }
  return node;
}

/** Every addressable block, depth first. A toggle's title and body are its structure, not blocks. */
export function listBlocks(doc: ProseMirrorNode): { node: ProseMirrorNode; path: number[] }[] {
  const out: { node: ProseMirrorNode; path: number[] }[] = [];
  const visit = (parent: ProseMirrorNode, path: number[]) => {
    for (const [i, node] of (parent.content ?? []).entries()) {
      const at = [...path, i];
      if (node.type === "detailsContent") visit(node, at);
      else if (node.type !== "detailsSummary") {
        out.push({ node, path: at });
        if (CONTAINERS.has(node.type)) visit(node, at);
      }
    }
  };
  visit(doc, []);
  return out;
}

/** The run of adjacent blocks starting at `path`, checked to be blocks (not a toggle's own parts). */
export function blockRun(doc: ProseMirrorNode, path: number[], count = 1): ProseMirrorNode[] {
  const parent = nodeAt(doc, path.slice(0, -1));
  const start = path.at(-1)!;
  const nodes = (parent.content ?? []).slice(start, start + count);
  if (!CONTAINERS.has(parent.type) || parent.type === "details" || nodes.length !== count) throw conflict("No such blocks at this address; list the blocks again.");
  return nodes;
}

/** Replaces `remove` children of the container at `parentPath` from `index` with `nodes`, keeping the page valid. */
export function splice(doc: ProseMirrorNode, parentPath: number[], index: number, remove: number, nodes: ProseMirrorNode[]): ProseMirrorNode {
  if (!parentPath.length) {
    const content = [...(doc.content ?? [])];
    content.splice(index, remove, ...nodes);
    if (doc.type === "columns") {
      if (content.length < 2 || content.length > 3) throw invalid("A column group holds two or three columns.");
      // Widths were shares of the former number of columns.
      const same = content.length === doc.content?.length;
      return { ...doc, content: same ? content : content.map((c) => ({ ...c, attrs: { ...c.attrs, width: null } })) };
    }
    if (!content.length && HOLDS_BLOCKS.has(doc.type)) content.push({ type: "paragraph" });
    return { ...doc, content };
  }
  const [head, ...rest] = parentPath;
  const content = [...(doc.content ?? [])];
  content[head!] = splice(content[head!]!, rest, index, remove, nodes);
  return { ...doc, content };
}

export function destination(doc: ProseMirrorNode, position: Position): { parentPath: number[]; index: number } {
  if (position.parentPath) {
    const parent = nodeAt(doc, position.parentPath);
    if (parent.type === "details") return destination(doc, { parentPath: [...position.parentPath, 1] });
    if (!CONTAINERS.has(parent.type)) throw invalid("This block cannot hold other blocks.");
    return { parentPath: position.parentPath, index: parent.content?.length ?? 0 };
  }
  const path = (position.beforePath ?? position.afterPath)!;
  blockRun(doc, path);
  return { parentPath: path.slice(0, -1), index: path.at(-1)! + (position.afterPath ? 1 : 0) };
}

export function insertAt(doc: ProseMirrorNode, at: { parentPath: number[]; index: number }, nodes: ProseMirrorNode[]): ProseMirrorNode {
  const parent = nodeAt(doc, at.parentPath);
  for (const node of nodes) {
    if ((node.type === "column") !== (parent.type === "columns")) throw invalid("Columns go in column groups, and column groups hold only columns.");
    if (node.type === "columns" && !["doc", "column"].includes(parent.type)) throw invalid("A column group goes at the root of the page or in a column.");
    if (node.type !== "column" && !HOLDS_BLOCKS.has(parent.type)) throw invalid("This block cannot hold other blocks.");
  }
  return splice(doc, at.parentPath, at.index, 0, nodes);
}

export function moveBlocks(doc: ProseMirrorNode, path: number[], count: number, position: Position): ProseMirrorNode {
  const nodes = blockRun(doc, path, count);
  const parentPath = path.slice(0, -1);
  const start = path.at(-1)!;
  const to = destination(doc, position);
  const sameParent = samePath(to.parentPath, parentPath);
  if (sameParent && to.index >= start && to.index <= start + count) return doc;
  const inside = to.parentPath.length >= path.length && samePath(to.parentPath.slice(0, parentPath.length), parentPath) &&
    to.parentPath[parentPath.length]! >= start && to.parentPath[parentPath.length]! < start + count;
  if (inside) throw invalid("A block cannot go inside itself.");
  // Columns change place within their group; taking one out goes through delete_page_block.
  if (nodes[0]!.type === "column" && !sameParent) throw invalid("A column only moves within its group.");
  if (nodes[0]!.type === "column") {
    const rest = [...nodeAt(doc, parentPath).content!];
    rest.splice(start, count);
    rest.splice(to.index > start ? to.index - count : to.index, 0, ...nodes);
    return splice(doc, parentPath, 0, rest.length, rest);
  }
  // Put first at the destination, then take the originals out at their (possibly shifted) address.
  const added = insertAt(doc, to, nodes);
  const from = [...parentPath];
  const depth = to.parentPath.length;
  if (from.length > depth && samePath(from.slice(0, depth), to.parentPath) && from[depth]! >= to.index) from[depth]! += count;
  return splice(added, from, sameParent && to.index < start ? start + count : start, count, []);
}

/** A copy that nothing points at: new block ids, no edit marks, no date reminders. */
export function freshCopy(node: ProseMirrorNode): ProseMirrorNode {
  const attrs = node.attrs ? { ...node.attrs } : undefined;
  if (attrs) {
    if (typeof attrs.blockId === "string") attrs.blockId = randomUUID();
    for (const key of ["editedBy", "editedByName", "editedAt"]) delete attrs[key];
    if (node.type === "buttonBlock" || node.type === "calendarBlock") attrs.id = randomUUID();
    if (node.type === "dateMention") Object.assign(attrs, { id: randomUUID(), reminder: null, remindAt: null, remindUser: null });
  }
  return { ...node, ...(attrs ? { attrs } : {}), ...(node.content ? { content: node.content.map(freshCopy) } : {}) };
}

export const holds = (node: ProseMirrorNode, test: (n: ProseMirrorNode) => boolean): boolean =>
  test(node) || (node.content ?? []).some((c) => holds(c, test));
