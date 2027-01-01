import { isDeepStrictEqual } from "node:util";
import { buttonConfigSchema, type ButtonConfig, type ButtonStep, type FormChoiceSource } from "@nootion/shared";
import { currentTokenScope } from "./api-tokens.js";
import * as Y from "yjs";
import { CONTENT_FIELD, yDocToProsemirrorJSON, type ProseMirrorNode } from "./collab.js";
import { listProperties } from "./databases.js";
import type { Db } from "./db/index.js";
import { HttpError } from "./http.js";
import { nodeKey } from "./node-keys.js";
import { getPageRole } from "./permissions.js";

/**
 * A button runs with the rights of whoever clicks it, which may be far more than the API token that wrote it. So a
 * button written with a token may only do what that token could do itself: change what its spaces hold, without
 * computed texts or page content (they read with the clicker's rights) and without sending anything out. Buttons people made are
 * left as they are, as long as a token writes them back unchanged.
 */
const COMPUTED = /\{\{\s*(=|calc\.|page\.content)/i;

/** Whether any text of a step is computed, tested as written (its JSON form would hide line breaks). */
const computed = (value: unknown): boolean =>
  typeof value === "string"
    ? COMPUTED.test(value)
    : !!value && typeof value === "object" && Object.entries(value).some(([key, v]) => computed(key) || computed(v));

function reaches(db: Db, userId: string, step: ButtonStep, inside: ReadonlySet<string>): boolean {
  if (step.type === "webhook" || step.type === "open" || computed(step)) return false;
  const targets = step.type === "add_row" ? [step.databaseId] : step.type === "create_page" ? [step.parentId, step.templateId] : [];
  // getPageRole only answers for pages within the token's spaces.
  return targets.every((id) => !id || inside.has(id) || !!getPageRole(db, userId, id));
}

const refused = () =>
  new HttpError(403, "button_out_of_scope", "A button written with an API token may only use databases and pages the token reaches, without webhooks, links to open, formulas, calculations or page content.");

function buttonsOf(doc: ProseMirrorNode | null | undefined, out: unknown[] = []): unknown[] {
  if (doc?.type === "buttonBlock") out.push(doc.attrs?.config);
  doc?.content?.forEach((n) => buttonsOf(n, out));
  return out;
}

/** Whether a field's choices come from within the token's spaces. */
function reachesSource(db: Db, userId: string, source: FormChoiceSource, inside: ReadonlySet<string>): boolean {
  if (inside.has(source.databaseId)) return true;
  if (!getPageRole(db, userId, source.databaseId)) return false;
  const target = listProperties(db, source.databaseId).find((p) => p.id === source.propertyId)?.config.databaseId;
  return !target || !!getPageRole(db, userId, target);
}

/**
 * The settings without the steps and choice sources the current token may not write; null when nothing has to change.
 * `inside` holds the pages of a template file being used: they don't exist yet, and go where the token writes.
 */
/** Settings saved before webhooks could be signed say nothing of it: the same as not signed. */
const unsigned = (config: unknown): unknown =>
  JSON.parse(JSON.stringify(config ?? null, function (this: { type?: unknown }, key, value) {
    return key === "sign" && value === false && this.type === "webhook" ? undefined : value;
  }));

export function limitedButton(db: Db, userId: string, config: unknown, existing: unknown[] = [], inside: ReadonlySet<string> = new Set()): ButtonConfig | null {
  if (!currentTokenScope() || existing.some((e) => isDeepStrictEqual(unsigned(e), unsigned(config)))) return null;
  const parsed = buttonConfigSchema.safeParse(config);
  // Settings the server can't read never run.
  if (!parsed.success) return null;
  const steps = parsed.data.steps.filter((s) => reaches(db, userId, s, inside));
  let dropped = false;
  const fields = parsed.data.form?.fields.map(({ source, ...f }) => {
    if (!source || reachesSource(db, userId, source, inside)) return { ...f, ...(source ? { source } : {}) };
    dropped = true;
    return f;
  });
  if (!dropped && steps.length === parsed.data.steps.length) return null;
  return { ...parsed.data, steps, form: parsed.data.form && { ...parsed.data.form, fields: fields! } };
}

export function assertTokenButton(db: Db, userId: string, config: unknown, existing: unknown[] = []) {
  if (limitedButton(db, userId, config, existing)) throw refused();
}

/** Content as an agent reads its JSON: a button's webhook addresses and bodies can hold secrets, so they are not shown. */
export function withoutWebhooks(node: ProseMirrorNode): ProseMirrorNode {
  const config = node.type === "buttonBlock" ? (node.attrs?.config as ButtonConfig | undefined) : undefined;
  if (Array.isArray(config?.steps) && config.steps.some((s) => s?.type === "webhook"))
    return { ...node, attrs: { ...node.attrs, config: { ...config, steps: config.steps.map((s) => (s?.type === "webhook" ? { type: "webhook", url: "[redacted]" } : s)) } } };
  return node.content ? { ...node, content: node.content.map(withoutWebhooks) } : node;
}

/** A button written back as read, webhooks hidden, is the button as it was (each once). */
export function restoreWebhooks(doc: ProseMirrorNode, current: ProseMirrorNode) {
  const hidden = new Map<string, ProseMirrorNode[]>();
  const each = (node: ProseMirrorNode, fn: (button: ProseMirrorNode) => void) => {
    if (node.type === "buttonBlock") fn(node);
    node.content?.forEach((n) => each(n, fn));
  };
  each(current, (button) => {
    const shown = withoutWebhooks(button);
    if (shown === button) return;
    const key = nodeKey(shown);
    hidden.set(key, [...(hidden.get(key) ?? []), button]);
  });
  each(doc, (button) => {
    const was = hidden.get(nodeKey(button))?.shift();
    if (was) button.attrs = was.attrs;
  });
}

const syncedSources = (doc: ProseMirrorNode | null | undefined, out = new Set<string>()) => {
  if (doc?.type === "syncedBlock" && typeof doc.attrs?.sourceId === "string") out.add(doc.attrs.sourceId);
  doc?.content?.forEach((n) => syncedSources(n, out));
  return out;
};

/** The same check for every button of content a token sends, against the buttons the page already has. */
export function assertTokenButtons(db: Db, userId: string, doc: ProseMirrorNode, current: ProseMirrorNode | null = null) {
  if (!currentTokenScope()) return;
  // A synced block shows its source to whoever reads the page: a token only adds those it can read itself.
  const held = syncedSources(current);
  for (const id of syncedSources(doc))
    if (!held.has(id) && !getPageRole(db, userId, id))
      throw new HttpError(403, "synced_out_of_scope", "A synced block written with an API token must show a block the token can read.");
  const existing = buttonsOf(current);
  for (const config of buttonsOf(doc)) assertTokenButton(db, userId, config, existing);
}

/**
 * Applies a change that merges content sent with a token (desktop sync), then keeps each new or altered button to the
 * steps the token may write. A refusal would leave the whole sync stuck, so only those steps are left out.
 */
export function limitMergedButtons(db: Db, userId: string | undefined, doc: Y.Doc, merge: () => void) {
  if (!userId || !currentTokenScope()) return merge();
  doc.transact(() => {
    const existing = buttonsOf(yDocToProsemirrorJSON(doc));
    merge();
    const walk = (parent: Y.XmlFragment) => {
      for (const child of parent.toArray()) {
        if (!(child instanceof Y.XmlElement)) continue;
        if (child.nodeName === "buttonBlock") {
          const limited = limitedButton(db, userId, child.getAttribute("config"), existing);
          if (limited) child.setAttribute("config", limited as unknown as string);
        }
        walk(child);
      }
    };
    walk(doc.getXmlFragment(CONTENT_FIELD));
  });
}
