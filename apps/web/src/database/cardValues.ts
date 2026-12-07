import type { CellValue } from "@nootion/shared";

export const isEmpty = (v: CellValue | undefined) => v === null || v === undefined || v === "" || v === false || (Array.isArray(v) && !v.length);

/** Whether a card shows a property: checkboxes always, so they can be ticked from the card; others when set. */
export const shownOnCard = (prop: { type: string }, v: CellValue | undefined) => prop.type === "checkbox" || !isEmpty(v);
