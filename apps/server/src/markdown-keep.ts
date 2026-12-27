import { isDeepStrictEqual } from "node:util";
import type { ProseMirrorNode } from "./collab.js";
import type { Db } from "./db/index.js";
import { HttpError } from "./http.js";
import { toMarkdown } from "./markdown.js";
import { parseMarkdown, type MarkdownInOptions } from "./markdown-in.js";
import { canReadSynced, inlineSyncedBlocks } from "./synced-blocks.js";

/**
 * A rewrite from Markdown must not silently damage what the page holds. A block written back as it was read is put
 * back exactly as stored (colors, page links, files, column groups…). A block that is changed or left out, and that
 * Markdown cannot express, is listed and the rewrite refused unless the caller accepts the loss. A block with no
 * Markdown at all (a table of contents…) cannot be written back, so it always stays.
 */
export interface KeepContext {
  db: Db;
  userId: string;
  appUrl: string;
  options: MarkdownInOptions;
}

/** The Markdown of blocks, exactly as reading the page returns it. */
export function blocksMarkdown(ctx: KeepContext, nodes: ProseMirrorNode[]): string {
  const doc = inlineSyncedBlocks(ctx.db, { type: "doc", content: nodes }, canReadSynced(ctx.db, ctx.userId));
  return toMarkdown(doc, { file: (id) => `${ctx.appUrl}/api/attachments/${id}`, page: (id) => `${ctx.appUrl}/page/${id}` });
}

/** What a block says, leaving out who edited it, its link anchor and defaults the editor writes. */
function plain(node: ProseMirrorNode, appUrl: string): unknown {
  const address = (v: unknown) => (typeof v === "string" && v.startsWith(`${appUrl}/api/attachments/`) ? v.slice(appUrl.length) : v);
  const attrs = Object.entries(node.attrs ?? {})
    .filter(([k, v]) => !["editedBy", "editedByName", "editedAt", "blockId"].includes(k) && v !== null && v !== undefined && v !== false && v !== "")
    .filter(([k, v]) => !(v === 1 && ["start", "colspan", "rowspan"].includes(k)))
    .map(([k, v]) => [k, address(v)]);
  const marks = (node.marks ?? [])
    .map((m) => (m.type === "link" ? { type: m.type, href: address(m.attrs?.href) } : { type: m.type, ...(m.attrs ?? {}) }))
    .sort((a, b) => a.type.localeCompare(b.type));
  const content: { type?: string; text?: string; marks?: unknown }[] = [];
  for (const child of node.content ?? []) {
    const c = plain(child, appUrl) as (typeof content)[number];
    const last = content.at(-1);
    if (c.type === "text" && last?.type === "text" && isDeepStrictEqual(last.marks, c.marks)) last.text! += c.text;
    else content.push(c);
  }
  return {
    type: node.type,
    ...(node.text !== undefined ? { text: node.text } : {}),
    ...(attrs.length ? { attrs: Object.fromEntries(attrs) } : {}),
    ...(marks.length ? { marks } : {}),
    ...(content.length ? { content } : {}),
  };
}

const blank = (n: ProseMirrorNode) => n.type === "paragraph" && !n.content?.length;

/**
 * The blocks to write in place of `current`, given those parsed from the new Markdown. Throws `content_loss` unless
 * `confirmLoss`, when a block that Markdown cannot express would be changed or removed.
 */
export function keepBlocks(ctx: KeepContext, current: ProseMirrorNode[], next: ProseMirrorNode[], confirmLoss: boolean): ProseMirrorNode[] {
  const same = (a: ProseMirrorNode[], b: ProseMirrorNode[]) =>
    isDeepStrictEqual(a.map((n) => plain(n, ctx.appUrl)), b.map((n) => plain(n, ctx.appUrl)));
  /** At each position of `next` taken by a kept block: what goes there, and how many parsed blocks it stands for. */
  const kept = new Map<number, { nodes: ProseMirrorNode[]; length: number }>();
  const taken = new Set<number>();
  const lost: string[] = [];
  let blanks: ProseMirrorNode[] = [];
  let after = 0;
  /** Blocks without Markdown waiting for their place, and where they go if the block after them is not kept. */
  let hidden: ProseMirrorNode[] = [];
  let anchor = 0;
  /** Changed or removed blocks since the last kept one. */
  let passed = 0;
  const inserted = new Map<number, ProseMirrorNode[]>();
  const insertHidden = () => {
    const at = Math.min(anchor, next.length);
    if (hidden.length) inserted.set(at, [...(inserted.get(at) ?? []), ...hidden]);
    hidden = [];
  };
  for (const node of current) {
    if (blank(node)) {
      blanks.push(node);
      continue;
    }
    const markdown = blocksMarkdown(ctx, [node]);
    if (!markdown) {
      if (!hidden.length) anchor = after + passed;
      hidden.push(...blanks, node);
      blanks = [];
      continue;
    }
    const read = parseMarkdown(markdown, ctx.options).content ?? [];
    const fits = (at: number) =>
      at + read.length <= next.length && read.every((_, i) => !taken.has(at + i)) && same(read, next.slice(at, at + read.length));
    // In order first, then anywhere: the block may have been moved up.
    const places = [...next.keys()];
    const at = read.length ? [...places.slice(after), ...places.slice(0, after)].find(fits) : undefined;
    if (at !== undefined) {
      // Before the block that follows it, unless that one moved up.
      if (at < after) insertHidden();
      kept.set(at, { nodes: [...hidden, ...blanks, node], length: read.length });
      hidden = [];
      passed = 0;
      for (let i = 0; i < read.length; i++) taken.add(at + i);
      after = at + read.length;
    } else if (!same(read, [node])) {
      const preview = markdown.replace(/\s+/g, " ").slice(0, 60);
      lost.push(preview ? `${node.type} ("${preview}")` : node.type);
    }
    if (at === undefined) passed++;
    blanks = [];
  }
  if (lost.length && !confirmLoss) {
    throw new HttpError(
      409,
      "content_loss",
      `Markdown cannot write these blocks back, and they would be lost or changed: ${lost.slice(0, 20).join(", ")}${lost.length > 20 ? `, and ${lost.length - 20} more` : ""}. ` +
        "Keep their Markdown exactly as read, edit around them with the block tools, or pass confirmLoss: true.",
    );
  }
  insertHidden();
  const out: ProseMirrorNode[] = [];
  const flush = (upTo: number) => {
    for (const [at, nodes] of [...inserted].sort((a, b) => a[0] - b[0])) {
      if (at > upTo) continue;
      out.push(...nodes);
      inserted.delete(at);
    }
  };
  for (let i = 0; i < next.length; ) {
    flush(i);
    const block = kept.get(i);
    if (block) {
      out.push(...block.nodes);
      i += block.length;
    } else out.push(next[i++]!);
  }
  flush(Infinity);
  return out;
}

/** Links that read back as a page's address become the page links the block had. */
function relink(ctx: KeepContext, old: ProseMirrorNode, node: ProseMirrorNode): ProseMirrorNode {
  const links = new Map<string, ProseMirrorNode>();
  const collect = (n: ProseMirrorNode) => {
    if (n.type === "pageLink" || n.type === "pageMention") links.set(`${ctx.appUrl}/page/${String(n.attrs?.pageId)}`, n);
    n.content?.forEach(collect);
  };
  collect(old);
  const walk = (n: ProseMirrorNode): ProseMirrorNode => {
    const href = n.marks?.find((m) => m.type === "link")?.attrs?.href;
    const link = typeof href === "string" ? links.get(href) : undefined;
    return link ?? (n.content ? { ...n, content: n.content.map(walk) } : n);
  };
  return links.size ? walk(node) : node;
}

/**
 * The same rule for one block rewritten from Markdown. A block that stays of its kind keeps its color, anchor and
 * page links, so only what the new Markdown really cannot carry counts as lost.
 */
export function keepBlock(ctx: KeepContext, old: ProseMirrorNode, next: ProseMirrorNode[], confirmLoss: boolean): ProseMirrorNode[] {
  const carry = (node: ProseMirrorNode): ProseMirrorNode =>
    node.type === old.type ? relink(ctx, old, { ...node, ...(old.attrs || node.attrs ? { attrs: { ...old.attrs, ...node.attrs } } : {}) }) : relink(ctx, old, node);
  const nodes = next.length === 1 ? [carry(next[0]!)] : next.map((n) => relink(ctx, old, n));
  const read = parseMarkdown(blocksMarkdown(ctx, [old]), ctx.options).content ?? [];
  // An empty paragraph has nothing to lose.
  const writable = blank(old) || (read.length === 1 && isDeepStrictEqual(plain(carry(read[0]!), ctx.appUrl), plain(old, ctx.appUrl)));
  if (!writable && !confirmLoss) {
    throw new HttpError(409, "content_loss", `Markdown cannot write this ${old.type} block back without loss. Use its own tool, or pass confirmLoss: true.`);
  }
  return nodes;
}
