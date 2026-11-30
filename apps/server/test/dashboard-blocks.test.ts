import { describe, expect, it } from "vitest";
import { contentRevision } from "../src/dashboard-blocks.js";

describe("dashboard content revision", () => {
  it("ignores only object key insertion order, including nested native attributes", () => {
    const first = { type: "doc", content: [{ type: "chart", attrs: { databaseId: "db", kind: "bar", future: { a: 1, b: 2 } } }, { type: "paragraph" }] };
    const reordered = { type: "doc", content: [{ type: "chart", attrs: { future: { b: 2, a: 1 }, kind: "bar", databaseId: "db" } }, { type: "paragraph" }] };
    expect(contentRevision(first)).toBe(contentRevision(reordered));
    expect(contentRevision({ ...first, content: [...first.content].reverse() })).not.toBe(contentRevision(first));
    expect(contentRevision({ type: "doc", content: [{ type: "chart", attrs: { databaseId: "db", kind: "line", future: { a: 1, b: 2 } } }, { type: "paragraph" }] })).not.toBe(contentRevision(first));
  });
});
