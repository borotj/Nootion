import { z } from "zod";
import { HttpError } from "./http.js";
import { viewConfigSchema, isActiveFilter, isRelationIdentityOperator, type DatabaseProperty, type DatabaseRow } from "@nootion/shared";

export const viewSettings = viewConfigSchema.pick({
  columns: true, calculations: true, filters: true, filterMode: true, simpleFilters: true, sorts: true,
  groupBy: true, dateProperty: true, calendarMode: true, timelineScale: true, showPreview: true, cardSize: true, previewPropertyId: true,
}).strict();

export function viewSettingsError(database: { properties: DatabaseProperty[]; rows: DatabaseRow[] }, settings: z.infer<typeof viewSettings>) {
  const ids = new Set(database.properties.map(p => p.id));
  const referenced = [
    ...(settings.columns ?? []).map(c => c.propertyId),
    ...Object.keys(settings.calculations ?? {}),
    ...(settings.filters ?? []).map(f => f.propertyId),
    ...(settings.simpleFilters ?? []).map(f => f.propertyId),
    ...(settings.sorts ?? []).map(s => s.propertyId),
    ...(settings.groupBy ? [settings.groupBy] : []),
    ...(settings.dateProperty ? [settings.dateProperty] : []),
  ];
  if (referenced.some(id => !ids.has(id))) return "A view setting refers to an unknown property.";
  for (const filter of [...(settings.filters ?? []), ...(settings.simpleFilters ?? [])]) {
    const prop = database.properties.find(p => p.id === filter.propertyId)!;
    // A computed column without a value has no inferred filter kind yet.
    if (!isRelationIdentityOperator(filter.operator) && (prop.type === "formula" || prop.type === "rollup") && !database.rows.length) continue;
    if (!isActiveFilter(filter, database)) return "Invalid or incomplete view filter.";
  }
  if (settings.dateProperty && !database.properties.some(p => p.id === settings.dateProperty && ["date", "created_time", "last_edited_time"].includes(p.type))) {
    return "The date property must contain dates.";
  }
  return null;
}

/** Validate an explicit selection; inherited and stale settings remain dormant. */
export function validatePreviewSelection(properties: DatabaseProperty[], type: string, selection: unknown) {
  if (selection === undefined || selection === null) return;
  if (type !== "gallery" || !properties.some(p => p.id === selection && p.type === "file")) {
    throw new HttpError(400, "invalid_input", "Select a file property of the gallery database.");
  }
}
