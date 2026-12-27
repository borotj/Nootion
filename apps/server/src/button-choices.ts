import { atLeast, t, type ButtonConfig, type FormChoice, type FormChoiceSource, type ResolvedFormField } from "@nootion/shared";
import { listProperties, listRowPages } from "./databases.js";
import type { Db } from "./db/index.js";
import { HttpError } from "./http.js";
import { getPageRole } from "./permissions.js";

/** The most rows a list offers. */
const MAX_CHOICES = 500;

const gone = () => new HttpError(400, "form_source", t("button.sourceMissing"));

/** The column a field reads its choices from, when the user can read it. */
function sourceColumn(db: Db, userId: string, source: FormChoiceSource) {
  if (!getPageRole(db, userId, source.databaseId)) throw gone();
  const property = listProperties(db, source.databaseId).find((p) => p.id === source.propertyId);
  if (!property || !["select", "multi_select", "status", "relation"].includes(property.type)) throw gone();
  return property;
}

/** Whether the choices are rows of another database, which people without an account never see. */
export const readsRows = (db: Db, userId: string, config: ButtonConfig) =>
  !!config.form?.fields.some((f) => f.source && sourceColumn(db, userId, f.source).type === "relation");

/** Choices as they are now, with the rights of the user: option names, or the rows a relation points to. */
export function choicesOf(db: Db, userId: string, source: FormChoiceSource): FormChoice[] {
  const property = sourceColumn(db, userId, source);
  if (property.type !== "relation") return (property.config.options ?? []).map((o) => ({ value: o.name, label: o.name }));
  const target = property.config.databaseId;
  if (!target || !getPageRole(db, userId, target)) throw gone();
  return listRowPages(db, target)
    .filter((r) => atLeast(getPageRole(db, userId, r.id), "viewer"))
    .slice(0, MAX_CHOICES)
    .map((r) => ({ value: r.id, label: r.title || t("common.untitled") }));
}

export const resolveFields = (db: Db, userId: string, config: ButtonConfig): ResolvedFormField[] =>
  (config.form?.fields ?? []).map((f) => (f.source ? { ...f, choices: choicesOf(db, userId, f.source) } : f));
