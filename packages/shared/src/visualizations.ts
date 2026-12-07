import type { CellValue, DatabaseProperty, DatabaseRow } from "./databases.js";

type VisualProperty = Pick<DatabaseProperty, "type" | "config">;
type NumericKind = "number" | "count" | "percent" | "days";

const numericTypes = ["number", "currency", "percent"];
export const nativeChartGroupTypes = ["title", "status", "select", "multi_select", "checkbox", "person", "created_by", "last_edited_by", "date", "created_time", "last_edited_time", "text", "url", "email", "number"] as const;
export const isComputedVisualProperty = (prop: VisualProperty) => prop.type === "formula" || prop.type === "rollup";

/** A rollup's configured function fixes its scalar kind; formulas are typed at evaluation time. */
export function visualRollupKind(prop: VisualProperty): NumericKind | null {
  if (prop.type !== "rollup" || !prop.config.relationPropertyId || !prop.config.targetPropertyId) return null;
  const fn = prop.config.rollupFunction;
  if (!fn) return null;
  if (["sum", "average", "median", "min", "max", "range"].includes(fn)) return "number";
  if (["count_all", "count_values", "count_unique", "count_empty", "count_not_empty", "checked", "unchecked"].includes(fn)) return "count";
  if (["percent_empty", "percent_not_empty", "percent_checked", "percent_unchecked"].includes(fn)) return "percent";
  if (fn === "date_range") return "days";
  return null;
}

export function visualNumericProperty(prop: VisualProperty): boolean {
  return numericTypes.includes(prop.type) || prop.type === "formula" || visualRollupKind(prop) !== null;
}

export function visualGroupProperty(prop: VisualProperty): boolean {
  return (nativeChartGroupTypes as readonly string[]).includes(prop.type) || prop.type === "formula" || visualRollupKind(prop) !== null;
}

/** Decode the native resolved cell; never coerce null, errors, strings or booleans to numbers. */
export function visualNumber(prop: VisualProperty, cell: CellValue | undefined): number | null {
  if (numericTypes.includes(prop.type)) return typeof cell === "number" && Number.isFinite(cell) ? cell : null;
  const kind = prop.type === "formula" ? "number" : visualRollupKind(prop);
  return kind !== null && cell && typeof cell === "object" && "kind" in cell && cell.kind === kind &&
    "value" in cell && typeof cell.value === "number" && Number.isFinite(cell.value) ? cell.value : null;
}

export type VisualGroupValue = { kind: "number"; value: number } | { kind: "text"; value: string } | { kind: "boolean"; value: boolean };

/** A computed grouping key uses the scalar kind and exact value, never a formatted label. */
export function visualGroupValue(prop: VisualProperty, cell: CellValue | undefined): VisualGroupValue | null {
  const number = visualNumber(prop, cell);
  if (number !== null) return { kind: "number", value: number };
  if (prop.type === "formula" && cell && typeof cell === "object" && "kind" in cell) {
    if (cell.kind === "text" && typeof cell.value === "string") return { kind: "text", value: cell.value };
    if (cell.kind === "boolean" && typeof cell.value === "boolean") return { kind: "boolean", value: cell.value };
  }
  return null;
}

export const visualGroupIdentity = (scalar: VisualGroupValue) => JSON.stringify([scalar.kind, scalar.value]);

export type ProgressCalculation = { propertyId: string; unit: "ratio" | "percent" };
export function isProgressCalculation(value: unknown): value is ProgressCalculation {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  return Object.keys(v).length === 2 && typeof v.propertyId === "string" && v.propertyId.length > 0 && v.propertyId.length <= 64 &&
    (v.unit === "ratio" || v.unit === "percent");
}

/** No averaging, implicit units or clamping: one selected row, one native scalar. */
export function visualProgress(rows: readonly DatabaseRow[], prop: DatabaseProperty | undefined, unit: ProgressCalculation["unit"]): number | null {
  if (rows.length !== 1 || !prop || !visualNumericProperty(prop)) return null;
  const value = visualNumber(prop, rows[0]!.values[prop.id]);
  const max = unit === "ratio" ? 1 : unit === "percent" ? 100 : 0;
  return value !== null && max > 0 && value >= 0 && value <= max ? value / max : null;
}

export interface VisualGroupKey {
  key: string;
  label: string;
  color?: string;
  order?: number;
}
export interface VisualGroup extends VisualGroupKey { value: number }

/** Group the already authorized, filtered native rows. Null means the entire result is unavailable. */
export function aggregateVisualGroups(
  rows: readonly DatabaseRow[],
  measure: DatabaseProperty | undefined,
  keysOf: (row: DatabaseRow) => VisualGroupKey[] | null,
  donut: boolean,
  otherLabel: string,
): VisualGroup[] | null {
  const map = new Map<string, VisualGroup>();
  for (const row of rows) {
    const keys = keysOf(row);
    if (!keys) return null;
    const raw = measure ? row.values[measure.id] : undefined;
    const n = measure ? visualNumber(measure, raw) : 1;
    if (n === null) {
      // Only a genuinely empty stored numeric cell can be omitted from a sum.
      if (measure && !isComputedVisualProperty(measure) && raw == null) continue;
      return null;
    }
    for (const key of keys) {
      const id = "group:" + key.key;
      const group = map.get(id) ?? { ...key, key: id, value: 0 };
      group.value += n;
      if (!Number.isFinite(group.value)) return null;
      map.set(id, group);
    }
  }
  let list = [...map.values()];
  // Validate the full set before folding "Others": a negative must never be hidden by that fold.
  if (donut && list.length) {
    const total = list.reduce((sum, group) => sum + group.value, 0);
    if (list.some(group => group.value < 0) || !Number.isFinite(total) || total <= 0) return null;
  }
  const ordered = list.some(g => g.order !== undefined && g.order < 1e9);
  list.sort((a, b) => ordered ? (a.order ?? 1e8) - (b.order ?? 1e8) : b.value - a.value);
  const maxGroups = 12;
  if (list.length > maxGroups) {
    const rest = list.slice(maxGroups - 1);
    const value = rest.reduce((sum, group) => sum + group.value, 0);
    if (!Number.isFinite(value)) return null;
    list = [...list.slice(0, maxGroups - 1), { key: "other", label: otherLabel, value }];
  }
  return list;
}

/** Whether a property can restrict a chart to the rows linked to the page that shows it. */
export function hostRelationProperty(prop: VisualProperty): boolean {
  return prop.type === "relation" && !!prop.config.databaseId;
}

/** Rows whose relation `prop` links to the host page; none when the page is unknown. */
export function rowsLinkedToHost(rows: DatabaseRow[], prop: Pick<DatabaseProperty, "id">, hostPageId: string | null | undefined): DatabaseRow[] {
  if (!hostPageId) return [];
  return rows.filter(row => {
    const v = row.values[prop.id];
    return Array.isArray(v) && (v as unknown[]).includes(hostPageId);
  });
}
