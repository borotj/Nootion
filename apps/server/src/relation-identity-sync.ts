import { eq } from "drizzle-orm";
import { hasRelationIdentityFilters, viewConfigSchema } from "@nootion/shared";
import type { Db, DbLike } from "./db/index.js";
import { pages } from "./db/schema.js";
import { canReadAs, listProperties, validateIdentityConfig } from "./databases.js";
import { HttpError } from "./http.js";

type SyncView = { databaseId: string; config: unknown; ownerPageId?: string | null; ownerBlockId?: string | null };

export const identitySyncUnavailable = () =>
  new HttpError(400, "relation_identity_sync_unavailable", "Relation identity filter synchronization unavailable.");

/** A single-space replica must not receive target identities from another space, even with a broader session.
 * A peer must explicitly support exact identity semantics. Never return a redacted canonical sync object.
 */
export function validateIdentitySyncView(db: Db, tx: DbLike, workspaceId: string, userId: string, view: SyncView, supported: boolean) {
  if (!hasRelationIdentityFilters(view.config)) return;
  if (!supported) throw identitySyncUnavailable();
  const nativeRead = canReadAs(db, userId);
  const canRead = (id: string) => {
    const row = tx.select({ workspaceId: pages.workspaceId }).from(pages).where(eq(pages.id, id)).get();
    return row?.workspaceId === workspaceId && nativeRead(id);
  };
  if (!canRead(view.databaseId) || !!view.ownerPageId !== !!view.ownerBlockId ||
    (view.ownerPageId && !canRead(view.ownerPageId))) throw identitySyncUnavailable();
  const source = tx.select({ kind: pages.kind }).from(pages).where(eq(pages.id, view.databaseId)).get();
  const parsed = viewConfigSchema.safeParse(view.config);
  if (source?.kind !== "database" || !parsed.success) throw identitySyncUnavailable();
  try {
    validateIdentityConfig(tx, listProperties(tx, view.databaseId), parsed.data, canRead);
  } catch (error) {
    if (error instanceof HttpError) throw identitySyncUnavailable();
    throw error;
  }
}
