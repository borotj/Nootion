import { beforeAll, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { yXmlFragmentToProseMirrorRootNode } from "@tiptap/y-tiptap";
import type { Schema } from "@tiptap/pm/model";

let schema: Schema;
let metricName: string;

beforeAll(async () => {
  // The editor modules read a mini-site tag from the page when they load.
  vi.stubGlobal("document", { querySelector: () => null, documentElement: {} });
  const { Metric, WIDGETS } = await import("../src/editor/nodes");
  schema = getSchema([StarterKit, ...WIDGETS]);
  metricName = Metric.name;
});

describe("retired Stat tile", () => {
  it("is not a node of the editor any more, and the Value block is", () => {
    expect(schema.nodes.stat).toBeUndefined();
    expect(schema.nodes[metricName]).toBeDefined();
  });

  it("leaves a page that still holds a stat node readable: the unknown block is skipped, the rest stays", () => {
    const doc = new Y.Doc();
    const fragment = doc.getXmlFragment("default");
    const paragraph = (text: string) => {
      const p = new Y.XmlElement("paragraph");
      p.insert(0, [new Y.XmlText(text)]);
      return p;
    };
    const stat = new Y.XmlElement("stat");
    stat.setAttribute("databaseId", "d1");
    stat.setAttribute("calc", "sum");
    fragment.insert(0, [paragraph("before"), stat, paragraph("after")]);
    const root = yXmlFragmentToProseMirrorRootNode(fragment, schema);
    expect(root.childCount).toBe(2);
    expect(root.textContent).toBe("beforeafter");
  });
});
