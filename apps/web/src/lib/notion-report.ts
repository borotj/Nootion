import { isMessageKey, numberFormat, t, type MessageKey, type NotionImportReport } from "@nootion/shared";

export const IMPORT_COUNTS = ["pages", "databases", "rows", "files", "updated", "unchanged"] as const;

/** Counts are operation outcomes, not a discovery count. Unknown categories are
 * conservatively treated as issues, never as evidence of empty discovery. */
export function importCompletion(report: NotionImportReport): MessageKey {
  const hasChanges = IMPORT_COUNTS.slice(0, -1).some(key => report[key] > 0) || (report.notes.converted ?? 0) > 0;
  const hasIssues = report.formulas.length > 0 || Object.entries(report.notes).some(([kind, count]) => kind !== "converted" && count > 0);
  if (hasIssues) return hasChanges ? "notion.doneWithIssues" : "notion.doneNoChangesWithIssues";
  if (hasChanges) return "notion.done";
  return report.unchanged > 0 ? "notion.doneUnchanged" : "notion.nothing";
}

export function importPhase(phase: string): string {
  const key = "notion.phase." + phase;
  return isMessageKey(key) ? t(key) : t("notion.phase.unknown");
}

export function importOutcome(kind: string): string {
  const key = "notion.note." + kind;
  return isMessageKey(key) ? t(key) : t("notion.note.unknown");
}

/** Translate only exact known codes, not arbitrary source text or operands.
 * Old and future reports may carry other detail strings; retain their existing content. */
export function importDetail(info: string, kind: string): string {
  if (!["conflict", "converted", "degraded", "omitted", "unresolved"].includes(kind)) return info;
  const key = "notion.reason." + info;
  return isMessageKey(key) ? t(key) : t("notion.reason.other");
}

export function importReportCsv(r: NotionImportReport): string {
  const header = [t("notion.csv.kind"), t("notion.csv.where"), t("notion.csv.item"), t("notion.csv.info"), t("notion.csv.link"), t("notion.csv.total"), t("notion.csv.listed")];
  const rows: string[][] = [];
  for (const [kind, n] of Object.entries(r.notes)) {
    const label = importOutcome(kind);
    const details = r.details?.[kind] ?? [];
    rows.push([label, "", "", n > details.length ? t("notion.details.more", { count: n - details.length }) : "", "", String(n), String(details.length)]);
    for (const d of details) rows.push([label, d.where, d.item ?? "", d.info ? importDetail(d.info, kind) : "", d.url ?? "", "", ""]);
  }
  for (const f of r.formulas) rows.push([t("notion.formulasTitle"), f.database, f.name, f.reason, f.url ?? "", "", ""]);
  const sep = numberFormat().format(1.5).includes(",") ? ";" : ",";
  // Quoted and protected against spreadsheet formula interpretation, including whitespace prefixes.
  const cell = (v: string) => `"${(/^[\t\r\n]|^\s*[=+\-@]/.test(v) ? `'${v}` : v).replace(/"/g, '""')}"`;
  return "\uFEFF" + [header, ...rows].map(row => row.map(cell).join(sep)).join("\r\n");
}
