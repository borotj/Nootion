import { z } from "zod";
import { parseNaturalDate } from "./dates.js";

/**
 * Buttons: a block in pages, or a column in databases, that runs steps when clicked, optionally after a form.
 * Texts in steps may hold variables between double braces, e.g. {{today}} or {{form.Amount}}: see buttonVariables.
 */

/** Text that may hold variables. */
const template = z.string().max(5000);

export const BUTTON_STEP_TYPES = ["add_row", "update_row", "create_page", "open", "webhook"] as const;
export type ButtonStepType = (typeof BUTTON_STEP_TYPES)[number];

export const buttonStepSchema = z.discriminatedUnion("type", [
  /** Adds a row to a database: cell values by column id, and optionally page content (Markdown). */
  z.object({
    type: z.literal("add_row"),
    databaseId: z.string().min(1).max(64),
    values: z.record(z.string(), template).default({}),
    content: template.optional(),
    open: z.boolean().default(false),
  }),
  /** Changes cells of the current row (a button column, or a button in a row's page). */
  z.object({ type: z.literal("update_row"), values: z.record(z.string(), template).default({}) }),
  /** Creates a page inside a page (the current one when parentId is null), from a template or not. */
  z.object({
    type: z.literal("create_page"),
    parentId: z.string().min(1).max(64).nullable().default(null),
    templateId: z.string().min(1).max(64).nullable().default(null),
    title: template.default(""),
    content: template.optional(),
    open: z.boolean().default(false),
  }),
  /** Opens a page (/page/…) or a link (https://…). */
  z.object({ type: z.literal("open"), url: template }),
  /**
   * Sends a POST request with JSON: the given body, or the button's context (user, page, row, form). With `sign`, it
   * carries a Standard Webhooks signature made with the server's signing secret ("Administration › Security").
   */
  z.object({ type: z.literal("webhook"), url: template, body: template.optional(), sign: z.boolean().default(false) }),
]);
export type ButtonStep = z.infer<typeof buttonStepSchema>;

export const FORM_FIELD_TYPES = ["text", "long_text", "number", "date", "select", "checkbox", "person", "file"] as const;
export type FormFieldType = (typeof FORM_FIELD_TYPES)[number];

/** A column a select field reads its choices from. */
export const formChoiceSourceSchema = z.object({ databaseId: z.string().min(1).max(64), propertyId: z.string().min(1).max(64) });
export type FormChoiceSource = z.infer<typeof formChoiceSourceSchema>;
export interface FormChoice {
  value: string;
  label: string;
}

/** The file fields whose answer a value takes: "{{form.<label>}}". */
export const fileFieldsIn = <F extends { type: string; label: string }>(text: string, fields: F[]): F[] =>
  fields.filter((f) => f.type === "file" && [...text.matchAll(/\{\{\s*form\.([^{}]+?)\s*\}\}/gi)].some((m) => m[1]!.toLowerCase() === f.label.toLowerCase()));

export const formFieldSchema = z.object({
  id: z.string().min(1).max(64),
  label: z.string().trim().min(1).max(100),
  type: z.enum(FORM_FIELD_TYPES),
  required: z.boolean().default(false),
  /** select: the choices. */
  options: z.array(z.string().trim().min(1).max(100)).max(100).optional(),
  /** select: read the choices from this column instead, when the form opens. */
  source: formChoiceSourceSchema.optional(),
  /** select: several choices can be ticked. */
  multiple: z.boolean().optional(),
  /** What the field starts with: every choice (several choices), or the day of the person filling in (date). */
  default: z.enum(["all", "today"]).optional(),
});
export type FormField = z.infer<typeof formFieldSchema>;
/** A field as a form shows it, its choices read. */
export type ResolvedFormField = FormField & { choices?: FormChoice[] };

export const BUTTON_COLORS = ["default", "blue", "green", "orange", "red", "purple"] as const;
export type ButtonColor = (typeof BUTTON_COLORS)[number];

/** How a button block sits: on a line of its own, after the button before it, or as a third of the line. */
export const BUTTON_LAYOUTS = ["line", "inline", "tile"] as const;

export const buttonConfigSchema = z.object({
  label: z.string().max(100).default(""),
  color: z.enum(BUTTON_COLORS).default("default"),
  layout: z.enum(BUTTON_LAYOUTS).default("line"),
  steps: z.array(buttonStepSchema).max(20).default([]),
  /** Filled in before the steps run; its answers are {{form.<label>}}. */
  form: z
    .object({
      title: z.string().max(200).default(""),
      fields: z.array(formFieldSchema).min(1).max(30),
    })
    .nullable()
    .default(null),
});
export type ButtonConfig = z.infer<typeof buttonConfigSchema>;
/** Settings as written, before defaults are filled in. */
export type ButtonConfigInput = z.input<typeof buttonConfigSchema>;

export const emptyButtonConfig = (): ButtonConfig => ({ label: "", color: "default", layout: "line", steps: [], form: null });

/** A form button as agents write it: a form, then rows added from the answers. */
export const buttonBlockCreate = z.strictObject({
  label: z.string().max(100),
  color: z.enum(BUTTON_COLORS).default("default"),
  layout: z.enum(BUTTON_LAYOUTS).default("line"),
  form: z.object({ title: z.string().max(200).default(""), fields: z.array(formFieldSchema).min(1).max(30) }),
  steps: z.array(buttonStepSchema.options[0]).min(1).max(20),
});
/** Changes one; what is left out is kept. */
export const buttonBlockUpdate = z.strictObject({
  blockId: z.string().min(1).max(64),
  expectedRevision: z.string().length(64),
  label: buttonBlockCreate.shape.label.optional(),
  color: z.enum(BUTTON_COLORS).optional(),
  layout: z.enum(BUTTON_LAYOUTS).optional(),
  form: buttonBlockCreate.shape.form.optional(),
  steps: buttonBlockCreate.shape.steps.optional(),
});

/** Local date and time of the person clicking, so that {{today}} is their day. */
const localNow = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);

export const runButtonInput = z.object({
  source: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("block"), pageId: z.string().min(1), blockId: z.string().min(1) }),
    z.object({ kind: z.literal("column"), databaseId: z.string().min(1), propertyId: z.string().min(1), rowId: z.string().min(1) }),
  ]),
  /** Answers to the form, by field id. */
  form: z.record(z.string(), z.unknown()).default({}),
  now: localNow,
});
export type RunButtonInput = z.infer<typeof runButtonInput>;

export interface RunButtonResult {
  /** Where to go next (a page or a link), if a step asked for it. */
  open: string | null;
  /** Pages and rows the steps made. */
  created: { id: string; title: string }[];
}

/** The variables offered in steps, for the editor's suggestions. `row.` and `form.` are followed by a name. */
export const BUTTON_VARIABLES = [
  "today",
  "now",
  "user",
  "user.email",
  "me",
  "page.title",
  "page.url",
  "page.content",
  "row.title",
  "created.url",
  "created.title",
] as const;

/**
 * {{calc.<viewId>.<propertyId>.<function>}} in a step's text: a calculation over the rows of a database view, filtered as
 * the view is, like a column calculation of a table (e.g. sum, average, count_values). `{{calc.<viewId>.count_all}}` counts rows.
 */
export function parseCalcVariable(name: string): { viewId: string; propertyId: string | null; fn: string } | null {
  const m = /^calc\.([^.{}\s]+)\.(?:([^.{}\s]+)\.)?([a-z_]+)$/i.exec(name.trim());
  return m ? { viewId: m[1]!, propertyId: m[2] ?? null, fn: m[3]!.toLowerCase() } : null;
}

/** {{= formula}} in a step's text: computed on the row the step runs for (its columns read with prop("…")). */
export const FORMULA_TEMPLATE = /\{\{\s*=([^{}]*?)\}\}/g;

/** Replaces {{variables}} in a text; unknown ones become empty. `escape` adapts values (e.g. to sit inside JSON). */
export function fillTemplate(text: string, vars: Record<string, string>, escape: (v: string) => string = (v) => v): string {
  return text.replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (_, name: string) => {
    const key = Object.keys(vars).find((k) => k.toLowerCase() === name.toLowerCase());
    return escape(key === undefined ? "" : vars[key]!);
  });
}

const TRUE_WORDS = new Set(["true", "1", "yes", "oui", "x", "✓", "✔", "on", "vrai", "ja", "wahr", "sí", "si", "verdadero", "vero"]);

/**
 * A cell value from the text a step gives for a column of this type, or undefined to leave the cell as it is
 * (empty text). Names of options are kept: the server matches them to the options.
 */
export function cellFromText(type: string, text: string, ctx: { now: Date; userId: string; order?: "dmy" | "mdy" }): unknown {
  const v = text.trim();
  if (!v) return undefined;
  const list = () =>
    v
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  switch (type) {
    case "number":
    case "currency":
    case "percent": {
      const n = Number(v.replace(/\s/g, "").replace(",", "."));
      if (!Number.isFinite(n)) throw new Error(`"${v}" is not a number`);
      return n;
    }
    case "checkbox":
      return TRUE_WORDS.has(v.toLowerCase());
    case "date": {
      if (/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/.test(v)) return { start: v, end: null };
      const parsed = parseNaturalDate(v, ctx.now, ctx.order ?? "dmy");
      if (!parsed) throw new Error(`"${v}" is not a date`);
      return { start: parsed.date, end: null };
    }
    case "multi_select":
    case "relation":
      return list();
    case "person":
      return list().map((id) => (id.toLowerCase() === "me" ? ctx.userId : id));
    default:
      return v;
  }
}
