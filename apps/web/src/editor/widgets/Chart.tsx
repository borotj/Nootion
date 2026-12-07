import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import type { NodeViewProps } from "@tiptap/react";
import { NodeViewWrapper } from "@tiptap/react";
import { BarChart3 } from "lucide-react";
import { aggregateVisualGroups, hostRelationProperty, intlLocale, isComputedVisualProperty, nativeChartGroupTypes, orderedOptions, rowsLinkedToHost, t, visualGroupProperty, visualGroupIdentity, visualGroupValue, visualNumericProperty, visualRollupKind, type DatabaseProperty, type DatabaseRow, type DateValue, type VisualGroupKey } from "@nootion/shared";
import { useUserDirectory } from "../../lib/queries";
import { pageTitle } from "../../lib/tree";
import { pageIcon } from "../../lib/icons";
import { formatCalc, formatNumber, formatValue, numberFormatOf } from "../../database/format";
import { Widget, empty, isPublic } from "../HomeWidgets";
import { DatabaseFields, Field, OPTION_HEX, PALETTE, field, useSettings, useViewRows } from "./shared";

type Kind = "bar" | "column" | "line" | "donut";
interface Group {
  key: string;
  label: string;
  value: number;
  color: string;
}

const GROUPABLE = (nativeChartGroupTypes as readonly string[]).filter(type => type !== "title");
type RollupTargets = Record<string, DatabaseProperty | null>;
function visualFormat(n: number, prop: DatabaseProperty, targets: RollupTargets) {
  const kind = visualRollupKind(prop);
  return kind ? formatCalc({ kind, value: n }, targets[prop.id]) : formatNumber(n, numberFormatOf(prop));
}

const monthLabel = (key: string) => new Date(`${key}-01T00:00:00`).toLocaleDateString(intlLocale(), { month: "short", year: "numeric" });

/** Keys (with labels and colors) a row falls under, for a grouping column. */
function keysOf(
  row: DatabaseRow,
  prop: DatabaseProperty | undefined,
  people: Record<string, string>,
  targets: RollupTargets,
): VisualGroupKey[] | null {
  if (!prop) return [{ key: "all", label: t("widget.chartAll") }];
  const v = prop.type === "title" ? row.title : row.values[prop.id];
  const none = { key: "", label: t("widget.chartNone"), order: 1e9 };
  if (isComputedVisualProperty(prop) || (prop.type === "number" && v != null)) {
    const scalar = visualGroupValue(prop, v);
    if (!scalar) return null;
    if (scalar.kind === "text" && scalar.value === "") return [none];
    const label = scalar.kind === "number" ? visualFormat(scalar.value, prop, targets) : scalar.kind === "boolean" ? t(scalar.value ? "common.yes" : "common.no") : scalar.value;
    // A numeric zero, text "0" and boolean false are distinct even when displayed alike.
    const typedLabel = prop.type === "formula" && scalar.kind !== "boolean" ? label + " · " + t(scalar.kind === "number" ? "type.number" : "type.text") : label;
    return [{ key: visualGroupIdentity(scalar), label: typedLabel, ...(scalar.kind === "boolean" ? { order: scalar.value ? 0 : 1 } : {}) }];
  }
  if (v === null || v === undefined || v === "" || (Array.isArray(v) && !v.length))
    return prop.type === "checkbox" ? [{ key: "no", label: t("common.no"), order: 1 }] : [none];
  switch (prop.type) {
    case "select":
    case "status":
    case "multi_select": {
      const ids = Array.isArray(v) ? (v as string[]) : [v as string];
      const options = orderedOptions(prop);
      return ids.map((id) => {
        const i = options.findIndex((o) => o.id === id);
        const o = options[i];
        return o ? { key: id, label: o.name, color: OPTION_HEX[o.color], order: i } : none;
      });
    }
    case "checkbox":
      return v ? [{ key: "yes", label: t("common.yes"), order: 0 }] : [{ key: "no", label: t("common.no"), order: 1 }];
    case "person":
    case "created_by":
    case "last_edited_by":
      return (v as string[]).map((id) => ({ key: id, label: people[id] ?? "?" }));
    case "date":
    case "created_time":
    case "last_edited_time": {
      const iso = typeof v === "string" ? v : (v as DateValue).start;
      const key = iso.slice(0, 7);
      return [{ key, label: monthLabel(key), order: Number(key.replace("-", "")) }];
    }
    default: {
      const text = formatValue(prop, v, people);
      return [{ key: text, label: text }];
    }
  }
}

function groups(rows: DatabaseRow[], group: DatabaseProperty | undefined, measure: DatabaseProperty | undefined, people: Record<string, string>, targets: RollupTargets, kind: Kind): Group[] | null {
  const list = aggregateVisualGroups(rows, measure, row => keysOf(row, group, people, targets), kind === "donut", t("widget.chartOther"));
  return list?.map((g, i) => ({ ...g, color: g.color ?? PALETTE[i % PALETTE.length]! })) ?? null;
}

export function ChartView({ node, updateAttributes, editor, extension }: NodeViewProps) {
  const attrs = node.attrs as { databaseId: string | null; viewId: string | null; kind: Kind; groupBy: string | null; measure: string; hostRelation?: string | null };
  // The page this chart is shown in, for "only rows linked to this page".
  const hostPageId = (extension.options as { pageId?: string | null }).pageId ?? null;
  const editable = editor.isEditable && !isPublic(extension);
  const settings = useSettings();
  const { db, data, rows: viewRows, invalidView, identityUnavailable, calculationReady, hasComputedFilters, computedFilterUnavailable } = useViewRows(isPublic(extension) ? null : attrs.databaseId, attrs.viewId);
  const directory = useUserDirectory();
  const people = useMemo(() => Object.fromEntries((directory.data ?? []).map((u) => [u.id, u.name])), [directory.data]);
  const props = useMemo(() => data?.properties ?? [], [data?.properties]);
  const groupProp = attrs.groupBy == null
    ? props.find(p => p.type === "status" || p.type === "select") ?? props.find(p => GROUPABLE.includes(p.type))
    : props.find(p => p.id === attrs.groupBy && visualGroupProperty(p));
  const numberProp = attrs.measure === "count" ? undefined : props.find(p => p.id === attrs.measure && visualNumericProperty(p));
  const hostProp = attrs.hostRelation ? props.find(p => p.id === attrs.hostRelation && hostRelationProperty(p)) : undefined;
  const rows = useMemo(() => (attrs.hostRelation ? (hostProp ? rowsLinkedToHost(viewRows, hostProp, hostPageId) : []) : viewRows), [attrs.hostRelation, hostProp, viewRows, hostPageId]);
  const invalidConfig = (attrs.groupBy != null && !groupProp) || (attrs.measure !== "count" && !numberProp) || (!!attrs.hostRelation && !hostProp);
  const computed = hasComputedFilters || !!(groupProp && isComputedVisualProperty(groupProp)) || !!(numberProp && isComputedVisualProperty(numberProp));
  const list = useMemo(
    () => data && !invalidConfig && !computedFilterUnavailable && (!computed || calculationReady)
      ? groups(rows, groupProp, numberProp, people, data.rollupTargets, attrs.kind) : null,
    [data, rows, groupProp, numberProp, people, attrs.kind, invalidConfig, computedFilterUnavailable, computed, calculationReady],
  );
  // Keeps the chart's height while it waits for a fresh calculation, so the page does not jump.
  const body = useRef<HTMLDivElement>(null);
  const lastHeight = useRef<number | undefined>(undefined);
  useLayoutEffect(() => {
    if (body.current) lastHeight.current = body.current.offsetHeight;
  });
  const fmt = (n: number) => numberProp && data ? visualFormat(n, numberProp, data.rollupTargets) : n.toLocaleString(intlLocale());
  if (isPublic(extension)) return <NodeViewWrapper />;

  const title = data ? (
    <Link to={`/page/${attrs.databaseId}`} className="hover:underline">
      {pageIcon(data.icon) ?? "🗃"} {pageTitle(data.title)}
      {groupProp && <span className="font-normal text-neutral-400"> · {numberProp ? `${numberProp.name} / ${groupProp.name}` : groupProp.name}</span>}
    </Link>
  ) : (
    t("widget.chart")
  );

  return (
    <Widget name="chart" icon={<BarChart3 size={14} />} title={title} tools={editable && settings.button}>
      {!attrs.databaseId ? (
        <div className={`${empty} flex flex-col items-start gap-2`}>
          <span>{editable ? t("widget.chartChoose") : t("calendarBlock.emptyReadOnly")}</span>
          {editable && (
            <button className="rounded bg-blue-600 px-2 py-1 text-xs text-white hover:bg-blue-700" onClick={(e) => settings.open(e.currentTarget)}>
              {t("widget.chooseDatabase")}
            </button>
          )}
        </div>
      ) : db.isError ? (
        <p className={empty}>🔒 {t("database.private")}</p>
      ) : invalidView ? (
        <p role="alert" data-widget-invalid-view className={empty}>{identityUnavailable ? t("filter.identityUnavailable") : `${t("widget.view")}: ${t("error.notFound")}`}</p>
      ) : !data || (computed && !calculationReady && db.isFetching) ? (
        <p className={empty} style={{ minHeight: lastHeight.current }}>{t("common.loading")}</p>
      ) : list === null || (!list.length && rows.length > 0) ? (
        <p role="alert" data-widget-value-unavailable className={empty}>{t("widget.valueUnavailable")}</p>
      ) : !list.length ? (
        <p className={empty}>{t("widget.rowsEmpty")}</p>
      ) : (
        <div ref={body}>
          <ChartBody kind={attrs.kind} list={list} fmt={fmt} />
        </div>
      )}
      {settings.panel(
        <>
          <DatabaseFields
            databaseId={attrs.databaseId}
            viewId={attrs.viewId}
            onChange={(a) => updateAttributes(a.databaseId ? { ...a, groupBy: null, measure: "count", hostRelation: null } : a)}
          />
          {data && (
            <>
              <Field label={t("widget.chartKind")}>
                <div className="grid grid-cols-4 gap-1">
                  {(["bar", "column", "line", "donut"] as Kind[]).map((k) => (
                    <button
                      key={k}
                      onClick={() => updateAttributes({ kind: k })}
                      className={`rounded border px-1 py-1 text-xs ${attrs.kind === k ? "border-blue-500 bg-blue-50 text-blue-700 dark:bg-blue-950 dark:text-blue-300" : "border-neutral-300 hover:bg-neutral-100 dark:border-neutral-700 dark:hover:bg-neutral-800"}`}
                    >
                      {t(`widget.chart_${k}`)}
                    </button>
                  ))}
                </div>
              </Field>
              <Field label={t("widget.chartGroupBy")}>
                <select className={field} value={attrs.groupBy ?? groupProp?.id ?? ""} onChange={(e) => updateAttributes({ groupBy: e.target.value })}>
                  {attrs.groupBy != null && !groupProp && <option value={attrs.groupBy} disabled>{t("widget.valueUnavailable")}</option>}
                  {props
                    .filter(visualGroupProperty)
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                </select>
              </Field>
              <Field label={t("widget.chartMeasure")}>
                <select className={field} value={attrs.measure} onChange={(e) => updateAttributes({ measure: e.target.value })}>
                  {attrs.measure !== "count" && !numberProp && <option value={attrs.measure} disabled>{t("widget.valueUnavailable")}</option>}
                  <option value="count">{t("widget.chartCount")}</option>
                  {props
                    .filter(visualNumericProperty)
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {t("widget.chartSum", { name: p.name })}
                      </option>
                    ))}
                </select>
              </Field>
              <Field label={t("widget.chartHostRelation")}>
                <select className={field} value={attrs.hostRelation ?? ""} onChange={(e) => updateAttributes({ hostRelation: e.target.value || null })}>
                  {attrs.hostRelation != null && !hostProp && <option value={attrs.hostRelation} disabled>{t("widget.valueUnavailable")}</option>}
                  <option value="">{t("widget.chartHostRelationNone")}</option>
                  {props
                    .filter(hostRelationProperty)
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                </select>
              </Field>
              <p className="text-xs text-neutral-400">{t("widget.viewHelp")}</p>
            </>
          )}
        </>,
      )}
    </Widget>
  );
}

function ChartBody({ kind, list, fmt }: { kind: Kind; list: Group[]; fmt: (n: number) => string }) {
  const [hover, setHover] = useState<string | null>(null);
  const scale = Math.max(...list.map(g => Math.abs(g.value))) || 1;
  const max = Math.max(...list.map(g => g.value / scale), 0);
  const min = Math.min(...list.map(g => g.value / scale), 0);
  const span = max - min || 1;
  const position = (v: number) => (v / scale - min) / span;
  const zero = position(0) * 100;
  const box = "rounded-xl border border-neutral-200 p-3 dark:border-neutral-800";
  const dim = (g: Group) => (hover && hover !== g.key ? 0.35 : 1);

  if (kind === "bar")
    return (
      <div className={`${box} space-y-1.5`} data-chart="bar">
        {list.map((g) => (
          <div key={g.key} className="flex items-center gap-2 text-xs" onMouseEnter={() => setHover(g.key)} onMouseLeave={() => setHover(null)}>
            <span className="w-28 shrink-0 truncate text-right text-neutral-500" title={g.label}>
              {g.label}
            </span>
            <span className="relative h-5 min-w-0 flex-1">
              <span className="absolute inset-y-0 border-l border-neutral-300 dark:border-neutral-700" style={{ left: `${zero}%` }} />
              <span
                data-chart-value={g.value}
                className="absolute h-full rounded-sm transition-[width,opacity] duration-500 ease-out"
                style={{ left: `${Math.min(zero, position(g.value) * 100)}%`, width: `${Math.abs(position(g.value) * 100 - zero)}%`, background: g.color, opacity: dim(g) }}
              />
            </span>
            <span className="w-16 shrink-0 tabular-nums text-neutral-600 dark:text-neutral-300">{fmt(g.value)}</span>
          </div>
        ))}
      </div>
    );

  if (kind === "donut") {
    const total = list.reduce((s, g) => s + g.value, 0);
    let angle = -Math.PI / 2;
    const R = 60;
    const r = 38;
    const shown = list.find((g) => g.key === hover);
    return (
      <div className="@container" data-chart="donut">
        <div className={`${box} flex flex-col items-center gap-4 @sm:flex-row @sm:gap-6`}>
          <svg viewBox="-70 -70 140 140" className="h-40 w-40 shrink-0">
            {list.map((g) => {
              const share = g.value / total;
              const a0 = angle;
              const a1 = (angle += share * Math.PI * 2);
              if (share >= 0.9999) return <circle key={g.key} r={(R + r) / 2} fill="none" stroke={g.color} strokeWidth={R - r} />;
              const large = a1 - a0 > Math.PI ? 1 : 0;
              const p = (rad: number, a: number) => `${rad * Math.cos(a)} ${rad * Math.sin(a)}`;
              return (
                <path
                  key={g.key}
                  d={`M ${p(R, a0)} A ${R} ${R} 0 ${large} 1 ${p(R, a1)} L ${p(r, a1)} A ${r} ${r} 0 ${large} 0 ${p(r, a0)} Z`}
                  fill={g.color}
                  opacity={dim(g)}
                  className="transition-opacity duration-200"
                  onMouseEnter={() => setHover(g.key)}
                  onMouseLeave={() => setHover(null)}
                />
              );
            })}
            <text textAnchor="middle" dominantBaseline="middle" className="fill-neutral-700 text-[13px] font-semibold dark:fill-neutral-200">
              {fmt(shown ? shown.value : total)}
            </text>
          </svg>
          <ul className="w-full min-w-0 flex-1 space-y-1 text-xs">
            {list.map((g) => (
              <li
                key={g.key}
                className="flex items-center gap-2"
                style={{ opacity: dim(g) }}
                onMouseEnter={() => setHover(g.key)}
                onMouseLeave={() => setHover(null)}
              >
                <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: g.color }} />
                <span className="min-w-0 truncate">{g.label}</span>
                <span className="ml-auto tabular-nums text-neutral-500">
                  {fmt(g.value)} · {Math.round((g.value / total) * 100)}%
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    );
  }

  // Columns and line share a plot: values up, groups along.
  const W = 600;
  const H = 200;
  const pad = { l: 8, r: 8, t: 14, b: 34 };
  const step = (W - pad.l - pad.r) / list.length;
  const y = (v: number) => pad.t + (H - pad.t - pad.b) * (1 - position(v));
  const x = (i: number) => pad.l + step * (i + 0.5);
  const label = (s: string) => (s.length > 12 ? `${s.slice(0, 11)}…` : s);
  return (
    <div className={box} data-chart={kind}>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full overflow-visible">
        {[0.25, 0.5, 0.75, 1].map((f) => (
          <line
            key={f}
            x1={pad.l}
            x2={W - pad.r}
            y1={pad.t + (H - pad.t - pad.b) * (1 - f)}
            y2={pad.t + (H - pad.t - pad.b) * (1 - f)}
            className="stroke-neutral-200 dark:stroke-neutral-800"
            strokeDasharray="2 3"
          />
        ))}
        <line data-chart-zero x1={pad.l} x2={W - pad.r} y1={y(0)} y2={y(0)} className="stroke-neutral-300 dark:stroke-neutral-700" />
        {kind === "line" && (
          <>
            <path
              d={`M ${list.map((g, i) => `${x(i)} ${y(g.value)}`).join(" L ")} L ${x(list.length - 1)} ${y(0)} L ${x(0)} ${y(0)} Z`}
              fill="#2383e2"
              opacity={0.08}
            />
            <polyline points={list.map((g, i) => `${x(i)},${y(g.value)}`).join(" ")} fill="none" stroke="#2383e2" strokeWidth={2} strokeLinejoin="round" />
          </>
        )}
        {list.map((g, i) => (
          <g key={g.key} onMouseEnter={() => setHover(g.key)} onMouseLeave={() => setHover(null)}>
            <rect x={x(i) - step / 2} y={pad.t} width={step} height={H - pad.t - pad.b} fill="transparent" />
            {kind === "column" ? (
              <rect
                x={x(i) - Math.min(step * 0.35, 28)}
                y={Math.min(y(g.value), y(0))}
                width={Math.min(step * 0.7, 56)}
                height={Math.abs(y(0) - y(g.value))}
                data-chart-value={g.value}
                rx={3}
                fill={g.color}
                opacity={dim(g)}
                className="transition-opacity duration-200"
              />
            ) : (
              <circle
                data-chart-value={g.value}
                cx={x(i)}
                cy={y(g.value)}
                r={hover === g.key ? 5 : 3.5}
                fill="#fff"
                stroke="#2383e2"
                strokeWidth={2}
                className="transition-all duration-150"
              />
            )}
            {(hover === g.key || list.length <= 8) && (
              <text x={x(i)} y={y(g.value) - 6} textAnchor="middle" className="fill-neutral-600 text-[11px] tabular-nums dark:fill-neutral-300">
                {fmt(g.value)}
              </text>
            )}
            <text x={x(i)} y={H - pad.b + 16} textAnchor="middle" className="fill-neutral-500 text-[11px]">
              {label(g.label)}
            </text>
          </g>
        ))}
      </svg>
    </div>
  );
}
