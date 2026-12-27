import { useRef, useState, type FormEvent, type MutableRefObject } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Loader2 } from "lucide-react";
import { t, type ButtonColor, type ButtonConfig, type ResolvedFormField, type RunButtonInput, type RunButtonResult } from "@nootion/shared";
import { api } from "../lib/api";
import { useUserDirectory } from "../lib/queries";
import { Button, CancelButton, ErrorText, Modal, Select } from "../components/ui";
import { Popover } from "../database/Popover";

export const BUTTON_STYLES: Record<ButtonColor, string> = {
  default:
    "border-neutral-300 bg-white text-neutral-800 hover:bg-neutral-50 dark:border-neutral-600 dark:bg-neutral-800 dark:text-neutral-100 dark:hover:bg-neutral-700",
  blue: "border-blue-600 bg-blue-600 text-white hover:bg-blue-700",
  green: "border-green-600 bg-green-600 text-white hover:bg-green-700",
  orange: "border-orange-500 bg-orange-500 text-white hover:bg-orange-600",
  red: "border-red-600 bg-red-600 text-white hover:bg-red-700",
  purple: "border-violet-600 bg-violet-600 text-white hover:bg-violet-700",
};

const pad = (n: number) => String(n).padStart(2, "0");
/** Now, in the clicker's time zone: "2026-11-02T08:30". */
export function localNow(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** A button that runs its steps on the server, after its form if it has one, then opens what they asked for. */
export function ButtonAction({
  config,
  source,
  label,
  compact,
  tabIndex,
}: {
  config: ButtonConfig;
  source: RunButtonInput["source"] | null;
  /** Shown when the button has no label of its own. */
  label: string;
  compact?: boolean;
  /** -1 in a table, where the cell around the button is the one reached with the keyboard. */
  tabIndex?: number;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [form, setForm] = useState(false);
  const closeForm = useRef<(() => void) | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const runnable = !!source && config.steps.length > 0;
  // Choices read from columns are fetched each time the form opens.
  const sourced = !!config.form?.fields.some((f) => f.source);
  const choices = useQuery({
    queryKey: ["button-choices", source],
    queryFn: async () => (await api<{ fields: ResolvedFormField[] }>("/buttons/choices", { method: "POST", body: { source } })).fields,
    enabled: form && sourced && !!source,
    staleTime: 0,
    gcTime: 0,
  });

  async function run(answers: Record<string, unknown>) {
    setBusy(true);
    setError(null);
    try {
      const res = await api<RunButtonResult>("/buttons/run", { method: "POST", body: runBody(source!, answers) });
      if (closeForm.current) closeForm.current();
      else setForm(false);
      setDone(true);
      setTimeout(() => setDone(false), 1500);
      void qc.invalidateQueries();
      if (res.open?.startsWith("/")) navigate(res.open);
      else if (res.open) window.open(res.open, "_blank", "noopener,noreferrer");
    } catch (err) {
      setError(err);
      throw err;
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        ref={ref}
        type="button"
        tabIndex={tabIndex}
        disabled={!runnable || busy}
        title={runnable ? undefined : t("button.nothingToDo")}
        onClick={(e) => {
          e.stopPropagation();
          if (config.form) setForm(true);
          else void run({}).catch(() => undefined);
        }}
        className={`inline-flex max-w-full items-center gap-1.5 rounded-md border font-medium shadow-sm transition duration-150 active:scale-[.97] disabled:cursor-default disabled:active:scale-100 disabled:opacity-60 [@media(pointer:coarse)]:disabled:pointer-events-none ${
          compact ? "px-2 py-0.5 text-xs" : "px-3 py-1.5 text-sm"
        } ${BUTTON_STYLES[config.color]}`}
        data-button-run
      >
        {busy && <Loader2 size={compact ? 12 : 14} className="animate-spin" />}
        {done && <Check size={compact ? 12 : 14} className="nt-pop" />}
        <span className="truncate">{config.label || label}</span>
      </button>
      {error && !form && (
        <Popover anchor={ref.current} onClose={() => setError(null)} width={300}>
          <div className="p-2" data-button-error>
            <ErrorText error={error} />
          </div>
        </Popover>
      )}
      {form &&
        config.form &&
        createPortal(
          <ButtonForm
            title={config.form.title || config.label || label}
            fields={(sourced && choices.data) || config.form.fields}
            busy={busy || (sourced && choices.isFetching)}
            error={error ?? choices.error}
            onSubmit={(answers) => run(answers).catch(() => undefined)}
            closeRef={closeForm}
            onClose={() => {
              closeForm.current = null;
              setForm(false);
              setError(null);
            }}
          />,
          document.body,
        )}
    </>
  );
}

/** The form a button asks to fill in before its steps run. */
export function ButtonForm({
  title,
  fields,
  busy,
  error,
  onSubmit,
  onClose,
  closeRef,
  submitLabel = t("button.submit"),
}: {
  title: string;
  fields: ResolvedFormField[];
  busy: boolean;
  error: unknown;
  onSubmit: (answers: Record<string, unknown>) => void;
  onClose?: () => void;
  closeRef?: MutableRefObject<(() => void) | null>;
  submitLabel?: string;
}) {
  const [answers, setAnswers] = useState<Record<string, unknown>>({});
  const set = (id: string, value: unknown) => setAnswers((a) => ({ ...a, [id]: value }));
  // A field left alone sends what it starts with.
  const valueOf = (f: ResolvedFormField) => (answers[f.id] !== undefined ? answers[f.id] : startingValue(f));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSubmit(Object.fromEntries(fields.map((f) => [f.id, valueOf(f)]).filter(([, v]) => v !== undefined)));
  };
  const body = (
    <form onSubmit={submit} className="space-y-3" data-button-form>
      {fields.map((f) => (
        <FormFieldInput key={f.id} field={f} value={valueOf(f)} onChange={(v) => set(f.id, v)} />
      ))}
      <ErrorText error={error} />
      <div className="flex justify-end gap-2 pt-1">
        {onClose && (
          <CancelButton onClose={onClose} />
        )}
        <Button type="submit" disabled={busy}>
          {busy && <Loader2 size={14} className="animate-spin" />} {submitLabel}
        </Button>
      </div>
    </form>
  );
  if (!onClose) return body;
  return (
    <Modal title={title} onClose={onClose} closeRef={closeRef}>
      {body}
    </Modal>
  );
}

const inputClass =
  "w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm outline-none focus:border-blue-500 dark:border-neutral-700 dark:bg-neutral-900";

const choicesShown = (field: ResolvedFormField) => field.choices ?? (field.options ?? []).map((o) => ({ value: o, label: o }));

/** The request of a run: JSON, or multipart when files were picked, each under its field's id. */
function runBody(source: RunButtonInput["source"], answers: Record<string, unknown>) {
  const files = Object.entries(answers).filter((e): e is [string, File[]] => Array.isArray(e[1]) && e[1][0] instanceof File);
  const input = { source, form: Object.fromEntries(Object.entries(answers).filter(([id]) => !files.some(([f]) => f === id))), now: localNow() };
  if (!files.length) return input;
  const data = new FormData();
  data.append("input", JSON.stringify(input));
  for (const [id, list] of files) for (const file of list) data.append(id, file, file.name);
  return data;
}

function startingValue(field: ResolvedFormField): unknown {
  if (field.default === "all" && field.multiple) return choicesShown(field).map((c) => c.value);
  if (field.default === "today" && field.type === "date") {
    const now = new Date();
    return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
  }
  return undefined;
}

function FormFieldInput({ field, value, onChange }: { field: ResolvedFormField; value: unknown; onChange: (v: unknown) => void }) {
  const users = useUserDirectory();
  const label = (
    <span className="mb-1 block text-sm font-medium text-neutral-700 dark:text-neutral-300">
      {field.label}
      {field.required && <span className="text-red-500"> *</span>}
    </span>
  );
  const text = typeof value === "string" ? value : "";
  switch (field.type) {
    case "checkbox":
      return (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="h-4 w-4 accent-blue-600" checked={value === true} onChange={(e) => onChange(e.target.checked)} />
          {field.label}
        </label>
      );
    case "long_text":
      return (
        <label className="block">
          {label}
          <textarea className={inputClass} rows={4} value={text} required={field.required} onChange={(e) => onChange(e.target.value)} />
        </label>
      );
    case "file":
      return (
        <label className="block">
          {label}
          <input type="file" multiple className="w-full text-sm" required={field.required} onChange={(e) => onChange(e.target.files?.length ? [...e.target.files] : undefined)} />
        </label>
      );
    case "select":
      if (field.multiple) {
        const ticked = Array.isArray(value) ? (value as string[]) : [];
        return (
          <fieldset>
            <legend className="contents">{label}</legend>
            {choicesShown(field).map((o) => (
              <label key={o.value} className="flex items-center gap-2 py-1.5 text-sm">
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-blue-600"
                  checked={ticked.includes(o.value)}
                  // In the order of the choices, whatever the order they were ticked in.
                  onChange={(e) =>
                    onChange(choicesShown(field).map((c) => c.value).filter((v) => (v === o.value ? e.target.checked : ticked.includes(v))))
                  }
                />
                {o.label}
              </label>
            ))}
          </fieldset>
        );
      }
      return (
        <label className="block">
          {label}
          <Select className="w-full py-2" value={text} required={field.required} onChange={(e) => onChange(e.target.value)}>
            <option value="">-</option>
            {choicesShown(field).map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </Select>
        </label>
      );
    case "person":
      return (
        <label className="block">
          {label}
          <Select className="w-full py-2" value={text} required={field.required} onChange={(e) => onChange(e.target.value)}>
            <option value="">-</option>
            {(users.data ?? []).map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </Select>
        </label>
      );
    default:
      return (
        <label className="block">
          {label}
          <input
            className={inputClass}
            type={field.type === "date" ? "date" : "text"}
            inputMode={field.type === "number" ? "decimal" : undefined}
            value={text}
            required={field.required}
            onChange={(e) => onChange(e.target.value)}
          />
        </label>
      );
  }
}
