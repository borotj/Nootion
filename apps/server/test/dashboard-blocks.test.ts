import { describe, expect, it } from "vitest";
import { contentRevision, placementTarget, checkNestedRetry } from "../src/dashboard-blocks.js";

describe("dashboard content revision", () => {
  it("ignores only object key insertion order, including nested native attributes", () => {
    const first = { type: "doc", content: [{ type: "chart", attrs: { databaseId: "db", kind: "bar", future: { a: 1, b: 2 } } }, { type: "paragraph" }] };
    const reordered = { type: "doc", content: [{ type: "chart", attrs: { future: { b: 2, a: 1 }, kind: "bar", databaseId: "db" } }, { type: "paragraph" }] };
    expect(contentRevision(first)).toBe(contentRevision(reordered));
    expect(contentRevision({ ...first, content: [...first.content].reverse() })).not.toBe(contentRevision(first));
    expect(contentRevision({ type: "doc", content: [{ type: "chart", attrs: { databaseId: "db", kind: "line", future: { a: 1, b: 2 } } }, { type: "paragraph" }] })).not.toBe(contentRevision(first));
  });
});

describe("native nested dashboard placement", () => {
  const doc = { type: "doc", content: [
    { type: "columns", content: [
      { type: "column", attrs: { blockId: "left" }, content: [{ type: "paragraph", attrs: { blockId: "anchor" } }] },
      { type: "column", attrs: { blockId: "right" }, content: [{ type: "paragraph", attrs: { blockId: "other" } }] },
    ] },
    { type: "callout", content: [{ type: "columns", content: [{ type: "column", attrs: { blockId: "unsupported" }, content: [{ type: "paragraph" }] }] }] },
  ] };
  const expectedRevision = contentRevision(doc);
  it("uses physical direct-child positions, never arbitrary container paths", () => {
    expect(placementTarget(doc, { parentColumnId: "left", index: 1, expectedRevision })).toEqual({ parentPath: [0, 0], index: 1 });
    expect(placementTarget(doc, { parentColumnId: "right", beforeBlockId: "other", expectedRevision }, () => true)).toEqual({ parentPath: [0, 1], index: 0 });
    for (const placement of [
      { parentColumnId: "left", index: 0 },
      { parentColumnId: "left", index: 0, expectedRevision: "stale" },
      { parentColumnId: "left", index: 2, expectedRevision },
      { parentColumnId: "unsupported", index: 0, expectedRevision },
      { parentColumnId: "left", beforeBlockId: "other", expectedRevision },
      { parentColumnId: "left", beforeBlockId: "anchor", expectedRevision },
    ]) expect(() => placementTarget(doc, placement)).toThrow();
  });
  it("rejects duplicated physical IDs and nested retry relocation", () => {
    const duplicate = { ...doc, content: [...doc.content, { type: "paragraph", attrs: { blockId: "left" } }] };
    expect(() => placementTarget(duplicate, { parentColumnId: "left", index: 0, expectedRevision: contentRevision(duplicate) })).toThrow();
    expect(() => checkNestedRetry(doc, [0, 0, 0], { parentColumnId: "right", index: 0, expectedRevision })).toThrow();
    expect(() => checkNestedRetry(doc, [0, 0, 0], { parentColumnId: "left", index: 0, expectedRevision })).not.toThrow();
  });
});
