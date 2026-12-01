import { z } from "zod";
import { OPTION_COLORS } from "@nootion/shared";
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

export const widgetKinds = ["databaseRows", "progressBar", "chart", "calendarBlock", "upcomingEvents", "quoteOfDay"] as const;
export type WidgetKind = (typeof widgetKinds)[number];

// Defaults are native editor defaults, never used for a supplied invalid value.
export const widgetConfig = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("databaseRows"), ...database, viewId: nullableKey.default(null), limit: limit.default(5) }).strict(),
  z.object({ kind: z.literal("progressBar"), ...database, viewId: nullableKey.default(null), checkbox: nullableKey.default(null), calculation, label: label.default("") }).strict(),
  z.object({ kind: z.literal("chart"), ...database, viewId: nullableKey.default(null), chartType: chartType.default("bar"), groupBy: nullableKey.default(null), measure: measure.default("count") }).strict(),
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
  z.object({ kind: z.literal("chart"), ...dbPatch, chartType: chartType.optional(), groupBy: nullableKey.optional(), measure: measure.optional() }).strict(),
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
