import { z } from "zod";

export const MAX_BULK_ROWS = 30;
export const MAX_BULK_BYTES = 256 * 1024;
export const MAX_ITEM_BYTES = 32 * 1024;
export const MAX_MARKDOWN_BYTES = 16 * 1024;
export const BULK_BUDGET_MS = 15_000;
export const bulkId = z.string().min(1).max(64);
export const operationId = z.string().uuid();
export const revision = z.string().regex(/^[a-f0-9]{64}$/);
export const conflictPolicy = z.enum(["require_revision", "unconditional_patch"]);
export const bulkValues = z.record(z.string().min(1).max(200), z.unknown());
export const bulkCreateItem = z.object({
  operationId,
  values: bulkValues,
  markdown: z.string().max(MAX_MARKDOWN_BYTES).optional(),
}).strict();
export const bulkUpdateItem = z.object({
  operationId,
  rowId: bulkId,
  values: bulkValues,
  expectedRevision: revision.optional(),
}).strict();
export const bulkOperation = z.object({
  operationId,
  expectedRevision: revision.optional(),
  conflictPolicy: conflictPolicy.optional(),
}).strict();

export type BulkOperation = z.infer<typeof bulkOperation>;
export type BulkResult = {
  status: "committed" | "replayed" | "rejected" | "conflict" | "indeterminate" | "not_attempted";
  rowId?: string;
  historicalRevision?: string;
  code?: string;
  retryable?: boolean;
};

export function bytes(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value), "utf8");
}

export function itemLimitError(item: { values: Record<string, unknown>; markdown?: string }): string | null {
  if (bytes(item) > MAX_ITEM_BYTES) return "item_too_large";
  if (Object.keys(item.values).length > 100) return "too_many_properties";
  if (item.markdown !== undefined && Buffer.byteLength(item.markdown, "utf8") > MAX_MARKDOWN_BYTES) return "markdown_too_large";
  // Nested values are validated by the native cell schemas. Reject prototype-sensitive property keys before name resolution.
  if (Object.keys(item.values).some(k => k === "__proto__" || k === "constructor" || k === "prototype")) return "invalid_property_key";
  return null;
}
