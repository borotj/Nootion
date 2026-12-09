import { z } from "zod";
import { CHART_TITLE_MAX, OPTION_COLORS, chartDisplayDefaults, CHART_TEXT_MAX, CHART_TEXT_MIN, chartColors, chartHeights, chartSorts, chartValueLabels } from "@nootion/shared";
import { placement } from "./linked-view-contract.js";

const key = z.string().min(1).max(64);
const blockKey = z.string().min(1).max(100);
const revision = z.string().min(1).max(64);
const nullableKey = key.nullable();
const limit = z.union([z.literal(3), z.literal(5), z.literal(10), z.literal(20)]);
const days = z.union([z.literal(7), z.literal(14), z.literal(30), z.literal(90)]);
const chartType = z.enum(["bar", "column", "line", "donut"]);
const mode = z.enum(["month", "week"]);
const label = z.string().max(200);
const measure = z.string().min(1).max(64);
const calculation = z.object({ propertyId: key, unit: z.enum(["ratio", "percent"]) }).strict().nullable().optional();
const calendarSource = z.object({
  databaseId: key,
  propertyId: nullableKey,
  color: z.enum(OPTION_COLORS),
}).strict();
const sources = z.array(calendarSource).min(1).max(20);
const database = { databaseId: key, viewId: nullableKey };

/** Display settings of a native chart; omitted settings keep the editor defaults. */
export const chartDisplay = {
  chartTitle: z.string().max(CHART_TITLE_MAX).describe("Shown instead of the database name; empty for the default title."),
  sort: z.enum(chartSorts).describe("Group order: auto (option/date order, else largest first), view (the view's row sort), axisAsc/axisDesc (option, date, number or label order), valueAsc/valueDesc."),
  valueLabels: z.enum(chartValueLabels).describe("Column/line values on points: auto (always, turned vertical when crowded), horizontal, vertical, or hover (on hover or tap only)."),
  valueAxis: z.boolean().describe("Column/line value axis with a few ticks, formatted like the measured property (currency, decimals, thousands separator)."),
  fromZero: z.boolean().describe("Line chart axis includes zero; false fits the axis to the values. Columns always start at zero."),
  textSize: z.number().int().min(CHART_TEXT_MIN).max(CHART_TEXT_MAX).nullable().describe(`Text size of values, axis and group labels in whole pixels (${CHART_TEXT_MIN}-${CHART_TEXT_MAX}); null for the automatic size (default).`),
  chartHeight: z.enum(chartHeights).describe("Column/line plot height: compact, normal (default) or tall."),
  color: z.enum(chartColors).describe("auto (option colors, else a palette; line in blue) or one option color for every bar, column or the line. Donuts keep one color per slice."),
  grid: z.boolean().describe("Column/line horizontal gridlines at the axis ticks (default true)."),
};
export const chartDisplayConfig = {
  chartTitle: chartDisplay.chartTitle.default(chartDisplayDefaults.chartTitle),
  sort: chartDisplay.sort.default(chartDisplayDefaults.sort),
  valueLabels: chartDisplay.valueLabels.default(chartDisplayDefaults.valueLabels),
  valueAxis: chartDisplay.valueAxis.default(chartDisplayDefaults.valueAxis),
  fromZero: chartDisplay.fromZero.default(chartDisplayDefaults.fromZero),
  textSize: chartDisplay.textSize.default(chartDisplayDefaults.textSize),
  chartHeight: chartDisplay.chartHeight.default(chartDisplayDefaults.chartHeight),
  color: chartDisplay.color.default(chartDisplayDefaults.color),
  grid: chartDisplay.grid.default(chartDisplayDefaults.grid),
};
const chartDisplayPatch = {
  chartTitle: chartDisplay.chartTitle.optional(),
  sort: chartDisplay.sort.optional(),
  valueLabels: chartDisplay.valueLabels.optional(),
  valueAxis: chartDisplay.valueAxis.optional(),
  fromZero: chartDisplay.fromZero.optional(),
  textSize: chartDisplay.textSize.optional(),
  chartHeight: chartDisplay.chartHeight.optional(),
  color: chartDisplay.color.optional(),
  grid: chartDisplay.grid.optional(),
};
const hostRelation = nullableKey.describe("Relation property of the charted database: only rows linking to the page that shows the chart are counted. Null for all rows of the view.");

export const widgetKinds = ["databaseRows", "progressBar", "chart", "calendarBlock", "upcomingEvents", "quoteOfDay"] as const;
export type WidgetKind = (typeof widgetKinds)[number];

// Defaults are native editor defaults, never used for a supplied invalid value.
export const widgetConfig = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("databaseRows"), ...database, viewId: nullableKey.default(null), limit: limit.default(5) }).strict(),
  z.object({ kind: z.literal("progressBar"), ...database, viewId: nullableKey.default(null), checkbox: nullableKey.default(null), calculation, label: label.default("") }).strict(),
  z.object({ kind: z.literal("chart"), ...database, viewId: nullableKey.default(null), chartType: chartType.default("bar"), groupBy: nullableKey.default(null), measure: measure.default("count"), hostRelation: hostRelation.default(null), ...chartDisplayConfig }).strict(),
  z.object({ kind: z.literal("calendarBlock"), sources, mode: mode.default("month") }).strict(),
  z.object({ kind: z.literal("upcomingEvents"), sources, days: days.default(14) }).strict(),
  z.object({ kind: z.literal("quoteOfDay"), ...database, viewId: nullableKey.default(null), authorProp: nullableKey.default(null) }).strict(),
]);
export type WidgetConfig = z.infer<typeof widgetConfig>;

// Deliberately no default-bearing schemas in a patch: omitted means unchanged.
const dbPatch = { databaseId: key.optional(), viewId: nullableKey.optional() };
const widgetPatch = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("databaseRows"), ...dbPatch, limit: limit.optional() }).strict(),
  z.object({ kind: z.literal("progressBar"), ...dbPatch, checkbox: nullableKey.optional(), calculation, label: label.optional() }).strict(),
  z.object({ kind: z.literal("chart"), ...dbPatch, chartType: chartType.optional(), groupBy: nullableKey.optional(), measure: measure.optional(), hostRelation: hostRelation.optional(), ...chartDisplayPatch }).strict(),
  z.object({ kind: z.literal("calendarBlock"), sources: sources.optional(), mode: mode.optional() }).strict(),
  z.object({ kind: z.literal("upcomingEvents"), sources: sources.optional(), days: days.optional() }).strict(),
  z.object({ kind: z.literal("quoteOfDay"), ...dbPatch, authorProp: nullableKey.optional() }).strict(),
]);
export const widgetCreate = z.object({
  blockId: z.uuid().describe("New client-generated native UUID; reuse only for an identical creation retry."),
  expectedRevision: revision.describe("Fresh page revision from list_dashboard_widgets."),
  config: widgetConfig,
  placement: placement.optional(),
}).strict();
export const widgetUpdate = z.object({
  blockId: blockKey.describe("Existing native block ID, or a fresh UUID when adopting a legacy block."),
  expectedRevision: revision.describe("Fresh page revision from list_dashboard_widgets."),
  legacyPath: z.array(z.number().int().min(0)).min(1).max(50).optional().describe("Only to adopt a block without an ID, using its listed zero-based path and a new UUID."),
  config: widgetPatch,
}).strict();
