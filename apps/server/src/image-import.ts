import { createHash } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { t } from "@nootion/shared";
import { attachments, pages } from "./db/schema.js";
import { listProperties } from "./databases.js";
import { attachImage, downloadImage } from "./covers.js";
import { requirePageRole } from "./permissions.js";
import { assertUnlocked } from "./locks.js";
import { fromAutomation, rowSnapshot } from "./automations.js";
import { getInstanceSettings } from "./settings.js";
import { HttpError } from "./http.js";

/** Images copied from addresses into the files of database rows: at most this many per call. */
export const MAX_IMAGE_IMPORTS = 100;
/** No new download starts after this long; the ones running finish (each within ITEM_TIMEOUT_MS). */
const START_BUDGET_MS = 12_000;
const ITEM_TIMEOUT_MS = 8_000;
const PARALLEL = 6;
/** Same cap as a cover or any cell of files. */
const MAX_FILES_IN_CELL = 50;

export const imageImportItem = z
  .object({
    rowId: z.string().min(1).max(64),
    url: z.string().min(1).max(2048),
    name: z.string().max(100).optional(),
    propertyId: z.string().min(1).max(200).optional(),
    operationKey: z.string().min(1).max(64),
  })
  .strict();
export const imageImportInput = z.object({ items: z.array(imageImportItem).min(1).max(MAX_IMAGE_IMPORTS) }).strict();
export type ImageImportItem = z.infer<typeof imageImportItem>;

export interface ImageImportResult {
  index: number;
  rowId: string;
  status: "attached" | "replayed" | "rejected" | "failed" | "not_attempted";
  attachmentId?: string;
  code?: string;
  retryable?: boolean;
}

/** The attachment an operation key stands for: the same person, row and key always give the same id, so a repeat finds its file. */
export function importedAttachmentId(userId: string, rowId: string, operationKey: string): string {
  const h = createHash("sha256").update(`image-import\0${userId}\0${rowId}\0${operationKey}`).digest();
  h[6] = (h[6]! & 0x0f) | 0x50;
  h[8] = (h[8]! & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString("hex");
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20, 32)}`;
}

/** Whether an address is on the administrators' list (empty list: any public host). A name also allows its subdomains. */
export function hostAllowed(allowed: readonly string[], url: URL): boolean {
  if (!allowed.length) return true;
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  return allowed.some((h) => host === h || host.endsWith(`.${h}`));
}

function fileName(item: ImageImportItem, url: URL, ext: string): string {
  const raw = item.name ?? (decodeURIComponent(url.pathname.split("/").pop() ?? "").replace(/\.[a-z0-9]{2,5}$/i, "") || "image");
  const clean = raw.replace(/[\\/\r\n]/g, "_").replace(/\.[a-z0-9]{2,5}$/i, "").slice(0, 100) || "image";
  return `${clean}${ext}`;
}

type Failure = Pick<ImageImportResult, "status" | "code" | "retryable">;

function failureOf(err: unknown): Failure {
  if (err instanceof HttpError) {
    switch (err.code) {
      case "host_not_allowed": return { status: "rejected", code: "host_not_allowed", retryable: false };
      case "cover_private": return { status: "rejected", code: "url_not_allowed", retryable: false };
      case "too_large": return { status: "failed", code: "too_large", retryable: false };
      case "cover_not_image": return { status: "failed", code: "not_an_image", retryable: false };
      case "cover_download_failed": return { status: "failed", code: "download_failed", retryable: true };
      default: return { status: "rejected", code: /^[a-z0-9_]{1,64}$/.test(err.code ?? "") ? err.code! : "rejected", retryable: false };
    }
  }
  return { status: "failed", code: "internal_error", retryable: false };
}

/**
 * Copies images from addresses into rows, as `POST /api/databases/:id/image-imports`. Each item is checked and run on its
 * own, with the caller's rights on its row, so one failure never stops the others. Addresses are fetched like a cover's
 * (public addresses only, checked as the connection is made and on each redirection; images only, read from their bytes).
 */
export async function importImages(
  app: FastifyInstance,
  req: FastifyRequest,
  userId: string,
  databaseId: string,
  items: ImageImportItem[],
): Promise<{ databaseId: string; results: ImageImportResult[]; summary: Record<string, number> }> {
  const { db } = app;
  const properties = listProperties(db, databaseId);
  const allowed = getInstanceSettings(db).imageImportHosts;
  const acceptUrl = allowed.length ? (u: URL) => hostAllowed(allowed, u) : undefined;
  const maxBytes = Math.min(app.config.maxUploadMb, 25) * 1024 * 1024;
  const started = performance.now();
  const results: ImageImportResult[] = new Array(items.length);

  /** Adds a file to a cell of the row, unless it is there; the whole read and write happens without waiting. */
  function addToCell(rowId: string, propertyId: string, file: { id: string; name: string }, userIdFor: string): "added" | "present" | "full" {
    const row = db.select({ props: pages.props }).from(pages).where(eq(pages.id, rowId)).get();
    const props = { ...(row?.props ?? {}) } as Record<string, unknown>;
    const cell = (Array.isArray(props[propertyId]) ? props[propertyId] : []) as { id: string; name: string }[];
    if (cell.some((f) => f.id === file.id)) return "present";
    if (cell.length >= MAX_FILES_IN_CELL) return "full";
    props[propertyId] = [...cell, file];
    db.update(pages).set({ props, updatedAt: new Date(), updatedBy: userIdFor }).where(eq(pages.id, rowId)).run();
    return "added";
  }

  async function run(item: ImageImportItem, index: number): Promise<ImageImportResult> {
    const base = { index, rowId: item.rowId };
    try {
      const { page: row } = requirePageRole(db, userId, item.rowId, "editor");
      if (row.kind !== "row" || row.parentId !== databaseId || row.template) throw new HttpError(404, "not_found", t("error.notFound"));
      assertUnlocked(row);
      let propertyId: string | null = null;
      if (item.propertyId !== undefined) {
        const wanted = item.propertyId.toLowerCase();
        const prop = properties.find((p) => p.id === item.propertyId) ?? properties.find((p) => p.name.toLowerCase() === wanted);
        if (!prop) return { ...base, status: "rejected", code: "unknown_property", retryable: false };
        if (prop.type !== "file") return { ...base, status: "rejected", code: "not_a_file_property", retryable: false };
        propertyId = prop.id;
      }
      let url: URL;
      try {
        url = new URL(item.url);
      } catch {
        return { ...base, status: "rejected", code: "invalid_url", retryable: false };
      }
      if ((url.protocol !== "http:" && url.protocol !== "https:") || url.username || url.password) {
        return { ...base, status: "rejected", code: "invalid_url", retryable: false };
      }
      if (acceptUrl && !acceptUrl(url)) return { ...base, status: "rejected", code: "host_not_allowed", retryable: false };

      const id = importedAttachmentId(userId, item.rowId, item.operationKey);
      const done = db.select({ pageId: attachments.pageId, filename: attachments.filename }).from(attachments).where(eq(attachments.id, id)).get();
      let name = done?.filename ?? "";
      let replayed = !!done;
      if (done && done.pageId !== item.rowId) return { ...base, status: "rejected", code: "operation_key_conflict", retryable: false };
      if (!done) {
        if (propertyId) {
          const cell = db.select({ props: pages.props }).from(pages).where(eq(pages.id, item.rowId)).get()?.props?.[propertyId];
          if (Array.isArray(cell) && cell.length >= MAX_FILES_IN_CELL) return { ...base, status: "rejected", code: "file_cell_full", retryable: false };
        }
        const image = await downloadImage(item.url, maxBytes, app.coverSearch.allowPrivate, { timeoutMs: ITEM_TIMEOUT_MS, ...(acceptUrl ? { acceptUrl } : {}) });
        name = fileName(item, url, image.ext);
        try {
          await attachImage(db, app.config.dataDir, { id, pageId: item.rowId, userId, filename: name, data: image.data, mime: image.mime });
          app.extractor.wake();
        } catch (err) {
          // The same key sent twice at once: the other call stored it first.
          if (!db.select({ id: attachments.id }).from(attachments).where(eq(attachments.id, id)).get()) throw err;
          replayed = true;
        }
      }
      if (propertyId) {
        const before = fromAutomation(req) ? null : rowSnapshot(db, databaseId, item.rowId);
        const added = addToCell(item.rowId, propertyId, { id, name: name.slice(0, 255) }, userId);
        if (added === "full") return { ...base, status: "rejected", code: "file_cell_full", attachmentId: id, retryable: false };
        if (added === "added" && before) {
          const after = rowSnapshot(db, databaseId, item.rowId);
          if (after) await app.automations.rowChanged({ databaseId, rowId: item.rowId, before, after });
        }
      }
      return { ...base, status: replayed ? "replayed" : "attached", attachmentId: id };
    } catch (err) {
      if (!(err instanceof HttpError)) req.log.warn({ err }, "Image import failed");
      return { ...base, ...failureOf(err) };
    }
  }

  let next = 0;
  async function worker() {
    for (;;) {
      const index = next++;
      if (index >= items.length) return;
      const item = items[index]!;
      if (performance.now() - started >= START_BUDGET_MS || req.raw.destroyed) {
        results[index] = { index, rowId: item.rowId, status: "not_attempted", code: "budget_exhausted", retryable: true };
        continue;
      }
      results[index] = await run(item, index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(PARALLEL, items.length) }, worker));

  const summary: Record<string, number> = {};
  for (const r of results) summary[r.status] = (summary[r.status] ?? 0) + 1;
  return { databaseId, results, summary };
}
