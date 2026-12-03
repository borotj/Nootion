import { describe, expect, it } from "vitest";
import { applyView, type DatabaseProperty, type ViewConfig, type ViewContext } from "@nootion/shared";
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

const nativeContext: ViewContext = {
  properties, people: {}, related: {}, rollupTargets: {},
  rows: viewFixture.rows.map(row => ({
    id: row.title, title: row.title, icon: null, cover: null, coverPosition: 0,
    createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z", createdBy: null,
    values: { "local-score": row.score, "local-status": row.status },
  })),
};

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

  it("retains degraded ordinary and linked tables with independent settings and no misleading partial filter", () => {
    const source = viewFixture.views[3];
    const linked = viewFixture.views[4];
    const ordinary = convertNotionView(source, ctx);
    const local = convertNotionView(linked, ctx);
    expect(ordinary).toMatchObject({ outcome: "degraded", type: "table", config: {
      columns: [
        { propertyId: "local-title", hidden: false, width: 280 },
        { propertyId: "local-status", hidden: true, width: 140 },
        { propertyId: "local-score", hidden: false, width: 100 },
      ], sorts: [{ propertyId: "local-score", direction: "desc" }],
    } });
    expect(local).toMatchObject({ outcome: "degraded", type: "table", config: {
      columns: [
        { propertyId: "local-title", hidden: false, width: 240 },
        { propertyId: "local-score", hidden: true, width: 180 },
        { propertyId: "local-status", hidden: false, width: 200 },
      ], sorts: [{ propertyId: "local-score", direction: "asc" }],
    } });
    if (ordinary.outcome === "omitted" || local.outcome === "omitted") throw new Error("Representable table omitted");
    for (const v of [ordinary, local]) {
      expect(v.config.filters).toBeUndefined();
      expect(v.config.filterMode).toBeUndefined();
      expect(v.config.simpleFilters).toBeUndefined();
      expect(v.issues).toEqual([{
        path: "filter", reason: "unsupported_filter_expression", mayShowMoreRows: true,
        sourceConfiguration: { kind: "and", conditions: [
          { kind: "predicate", propertyId: "local-score", operator: "greater_than", operand: 2 },
          { kind: "or", reason: "mixed_boolean_operators", conditions: [
            { kind: "predicate", propertyId: "local-status", operator: "equals", operand: { nativeOptionId: "todo" } },
            { kind: "predicate", propertyId: "local-score", operator: "greater_than", operand: 7 },
          ] },
        ] },
      }]);
    }
    // Actual native evaluator, on the already authorized fixture row set.
    expect(applyView(nativeContext, ordinary.config).map(r => r.title)).toEqual(["D", "A", "B", "C", "E"]);
    expect(applyView(nativeContext, local.config).map(r => r.title)).toEqual(["C", "B", "A", "D", "E"]);
    // Existing MCP update settings can represent this particular expression as simple AND advanced OR.
    const repair: ViewConfig = {
      simpleFilters: [{ propertyId: "local-score", operator: "gt", value: 2 }],
      filterMode: "or",
      filters: [
        { propertyId: "local-status", operator: "is", value: "todo" },
        { propertyId: "local-score", operator: "gt", value: 7 },
      ],
    };
    const patched = { ...local.config, ...repair };
    expect(applyView(nativeContext, patched).map(r => r.title)).toEqual(viewFixture.expectedMixedRows);
    expect(applyView(nativeContext, { ...ordinary.config, ...repair }).map(r => r.title)).toEqual(["D", "A"]);
    expect(patched.columns).toEqual(local.config.columns);
    expect(patched.sorts).toEqual(local.config.sorts);
  });

  it("redacts private relation operands and unknown property and operator names in diagnostics", () => {
    const privateValue = "https://example.org/private-reference";
    const relation: DatabaseProperty = { id: "local-relation", name: "Related", type: "relation", config: { databaseId: "local-target" }, position: 5 };
    const extended: ViewConversionContext = { ...ctx, properties: [...ctx.properties, {
      source: { id: "relation", name: "Related", type: "relation" }, local: relation,
    }] };
    const v = convertNotionView({ ...viewFixture.views[0], filter: { or: [
      { property: "relation", relation: { contains: privateValue } },
      { property: privateValue, rich_text: { [privateValue]: privateValue } },
    ] } }, extended);
    expect(v).toMatchObject({ outcome: "degraded", issues: [{
      path: "filter", mayShowMoreRows: true, sourceConfiguration: { kind: "or", conditions: [
        { kind: "predicate", propertyId: "local-relation", operator: "contains", operand: "redacted", reason: "unavailable_relation_reference" },
        { kind: "predicate", operator: "unsupported", operand: "redacted", reason: "unresolved_property" },
      ] },
    }] });
    expect(JSON.stringify(v)).not.toContain(privateValue);
    if (v.outcome === "omitted") throw new Error("Representable table omitted");
    expect(v.config.filters).toBeUndefined();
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

  it("converts file presence filters, in either direction, and rejects any other file operand", () => {
    for (const [op, local] of [["is_not_empty", "is_not_empty"], ["is_empty", "is_empty"]] as const) {
      const v = convertNotionView({ ...viewFixture.views[0], filter: { and: [{ property: "files", files: { [op]: true } }] } }, ctx);
      expect(v).toMatchObject({ outcome: "converted", issues: [], config: { filterMode: "and" } });
      if (v.outcome === "omitted") throw new Error("View was omitted");
      expect(v.config.filters).toEqual([{ propertyId: "local-files", operator: local }]);
    }
    const falsy = convertNotionView({ ...viewFixture.views[0], filter: { property: "files", files: { is_not_empty: false } } }, ctx);
    expect(falsy).toMatchObject({ outcome: "degraded", issues: [{ path: "filter", reason: "unsupported_filter_expression" }] });
    const other = convertNotionView({ ...viewFixture.views[0], filter: { property: "files", files: { contains: "x" } } }, ctx);
    expect(other).toMatchObject({ outcome: "degraded", issues: [{ path: "filter", reason: "unsupported_filter_expression" }] });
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

  it("accepts documented source property names in presentation, never a local display name", () => {
    const v = convertNotionView({ ...viewFixture.views[0], configuration: { type: "table", properties: [
      { property_id: "Score", visible: false, width: 110 },
    ] } }, ctx);
    expect(v).toMatchObject({ outcome: "converted", config: { columns: [
      { propertyId: "local-score", hidden: true, width: 110 },
    ] } });
    const unmapped = { ...ctx, sourceProperties: [...ctx.properties.map(p => p.source), { id: "Score", name: "Unavailable" }] };
    const ambiguous = convertNotionView({ ...viewFixture.views[0], configuration: { type: "table", properties: [
      { property_id: "Score", visible: false },
    ] } }, unmapped);
    expect(ambiguous).toMatchObject({ outcome: "degraded", config: { columns: [] },
      issues: [{ reason: "unresolved_or_duplicate_column" }] });
    const filtered = convertNotionView({ ...viewFixture.views[0], filter: { property: "Score", number: { greater_than: 2 } } }, unmapped);
    expect(filtered).toMatchObject({ outcome: "degraded", issues: [
      { path: "filter", reason: "unsupported_filter_expression", mayShowMoreRows: true },
      { path: "configuration.properties.1", reason: "unresolved_or_duplicate_column" },
    ] });
    if (filtered.outcome === "omitted") throw new Error("Table omitted");
    expect(filtered.config.filters).toBeUndefined();
  });

  it("prioritizes exact source IDs, rejects duplicate and local-only names, and preserves real presentation limitations", () => {
    const collision = { ...ctx, properties: [...ctx.properties, {
      source: { id: "Score", name: "Different source", type: "date" }, local: { ...properties[3]!, id: "other-date" },
    }] };
    const v = convertNotionView({ ...viewFixture.views[0], configuration: { type: "table", properties: [
      { property_id: "Score", visible: true },
      { property_id: "score", visible: false, wrap: true },
      { property_id: "score", visible: true },
      { property_id: "Renamed locally", visible: true },
    ] } }, collision);
    expect(v).toMatchObject({ outcome: "degraded", config: { columns: [
      { propertyId: "other-date", hidden: false }, { propertyId: "local-score", hidden: true },
    ] }, issues: [
      { path: "configuration.properties.1", reason: "unsupported_column_setting" },
      { path: "configuration.properties.2", reason: "unresolved_or_duplicate_column" },
      { path: "configuration.properties.3", reason: "unresolved_or_duplicate_column" },
    ] });
  });

  it("does not echo unknown configuration keys into diagnostic paths or match local names", () => {
    const v = convertNotionView({ ...viewFixture.views[0], configuration: { type: "table", properties: [
      { property_id: "Renamed locally", visible: true },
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
