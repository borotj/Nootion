import { describe, expect, it } from "vitest";
import type { DatabaseProperty } from "@nootion/shared";
import { convertNotionView, type ViewConversionContext } from "../src/notion/view-convert.js";
import { viewFixture } from "./notion-view-fixture.js";

const properties: DatabaseProperty[] = [
  { id: "local-title", name: "Name", type: "title", config: {}, position: 0 },
  { id: "local-score", name: "Renamed locally", type: "number", config: {}, position: 1 },
  { id: "local-status", name: "Status", type: "status", config: { options: [
    { id: "todo", name: "Todo", color: "gray", group: "todo" },
    { id: "done", name: "Done", color: "green", group: "done" },
  ] }, position: 2 },
  { id: "local-date", name: "Due", type: "date", config: {}, position: 3 },
  { id: "local-files", name: "Images", type: "file", config: {}, position: 4 },
];
const ctx: ViewConversionContext = { properties: viewFixture.properties.map((source, i) => ({ source, local: properties[i]! })) };

describe("Notion saved view conversion", () => {
  it("maps source IDs, option IDs, explicit visibility and widths without using local names", () => {
    const v = convertNotionView(viewFixture.views[0], ctx);
    expect(v).toEqual({
      outcome: "converted", name: "Scored tasks", type: "table", issues: [],
      config: {
        filters: [{ propertyId: "local-score", operator: "gt", value: 2 }, { propertyId: "local-status", operator: "is", value: "todo" }],
        filterMode: "and", sorts: [{ propertyId: "local-score", direction: "desc" }],
        columns: [{ propertyId: "local-title", hidden: false, width: 260 }, { propertyId: "local-score", hidden: false, width: 110 }, { propertyId: "local-status", hidden: true }],
      },
    });
  });

  it("retains a gallery but omits a whole incompatible expression, not individual predicates", () => {
    const v = convertNotionView(viewFixture.views[1], ctx);
    expect(v).toMatchObject({ outcome: "degraded", type: "gallery", config: {
      sorts: [{ propertyId: "local-score", direction: "asc" }],
      columns: [{ propertyId: "local-title", hidden: false }, { propertyId: "local-score", hidden: true }],
      previewPropertyId: "local-files", showPreview: true, cardSize: "large",
    }, issues: [
      { path: "filter", reason: "unsupported_filter_expression", mayShowMoreRows: true },
      { path: "sorts.1", reason: "unsupported_sort" },
    ] });
    if (v.outcome === "omitted") throw new Error("Gallery was omitted");
    expect(v.config.filters).toBeUndefined();
    expect(JSON.stringify(v.config)).not.toContain("Missing");
  });

  it("maps calendar date and range independently of the gallery", () => {
    expect(convertNotionView(viewFixture.views[2], ctx)).toMatchObject({ outcome: "converted", type: "calendar",
      config: { dateProperty: "local-date", calendarMode: "week", columns: [{ propertyId: "local-title", hidden: false }, { propertyId: "local-score", hidden: true }] },
    });
  });

  it("does not infer an unsupported relation identity or silently remove active quick filters", () => {
    const v = convertNotionView({ ...viewFixture.views[0], filter: null,
      quick_filters: { score: { number: { greater_than: 2 } }, Unknown: { relation: { contains: "private-id" } } },
    }, ctx);
    expect(v).toMatchObject({ outcome: "degraded", issues: [{ path: "quick_filters", mayShowMoreRows: true }] });
    if (v.outcome === "omitted") throw new Error("Table was omitted");
    expect(v.config.simpleFilters).toBeUndefined();
    expect(JSON.stringify(v)).not.toContain("private-id");
  });

  it("ignores inactive quick filter chips and flattens only homogeneous expressions", () => {
    const v = convertNotionView({ ...viewFixture.views[0], filter: { and: [
      { property: "score", number: { greater_than: 2 } },
      { and: [{ property: "score", number: { less_than: 8 } }] },
    ] }, quick_filters: { score: {} } }, ctx);
    expect(v).toMatchObject({ outcome: "converted", config: { filterMode: "and", filters: [
      { propertyId: "local-score", operator: "gt", value: 2 },
      { propertyId: "local-score", operator: "lt", value: 8 },
    ] } });
  });

  it("does not mistake a 2026-03-11 status group name for an individual option", () => {
    const changed: ViewConversionContext = { properties: ctx.properties.map(p => p.source.id === "status"
      ? { ...p, source: { ...p.source, groups: [{ name: "Todo" }] } }
      : p) };
    const v = convertNotionView(viewFixture.views[0], changed);
    expect(v).toMatchObject({ outcome: "degraded", issues: [{ path: "filter", mayShowMoreRows: true }] });
    if (v.outcome === "omitted") throw new Error("Table was omitted");
    expect(v.config.filters).toBeUndefined();
  });

  it("does not echo unknown configuration keys into diagnostic paths or match a property ID by name", () => {
    const v = convertNotionView({ ...viewFixture.views[0], configuration: { type: "table", properties: [
      { property_id: "Score", visible: true },
    ], "https://example.org/private": "private-value" } }, ctx);
    expect(v).toMatchObject({ outcome: "degraded", issues: [
      { path: "configuration.properties.0", reason: "unresolved_or_duplicate_column" },
      { path: "configuration", reason: "unsupported_setting" },
    ] });
    expect(JSON.stringify(v)).not.toContain("example.org");
    expect(JSON.stringify(v)).not.toContain("private-value");
  });

  it("does not infer filter or sort semantics after a local property type change", () => {
    const changed: ViewConversionContext = { properties: ctx.properties.map(p => p.source.id === "score"
      ? { ...p, local: { ...p.local, type: "text" } }
      : p) };
    const v = convertNotionView(viewFixture.views[0], changed);
    expect(v).toMatchObject({ outcome: "degraded", issues: [
      { path: "filter", mayShowMoreRows: true }, { path: "sorts.0", reason: "unsupported_sort" },
    ] });
    if (v.outcome === "omitted") throw new Error("Table was omitted");
    expect(v.config.filters).toBeUndefined();
    expect(v.config.sorts).toBeUndefined();
  });

  it("reports native width limits and never converts dashboard widgets into standalone tabs", () => {
    const v = convertNotionView({ ...viewFixture.views[0], configuration: { type: "table", properties: [
      { property_id: "score", visible: false, width: 1500 },
    ] } }, ctx);
    expect(v).toMatchObject({ outcome: "degraded", config: { columns: [{ propertyId: "local-score", hidden: true, width: 1200 }] },
      issues: [{ path: "configuration.properties.0.width", reason: "native_width_limit" }] });
    expect(convertNotionView({ ...viewFixture.views[0], dashboard_view_id: "widget-parent" }, ctx).outcome).toBe("omitted");
    expect(convertNotionView({ ...viewFixture.views[0], type: "map" }, ctx).outcome).toBe("omitted");
  });
});
