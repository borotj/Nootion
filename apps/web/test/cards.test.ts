import { expect, it } from "vitest";
import { shownOnCard } from "../src/database/cardValues";

it("keeps checkboxes on cards so they can be ticked, and hides other empty values", () => {
  expect(shownOnCard({ type: "checkbox" }, false)).toBe(true);
  expect(shownOnCard({ type: "checkbox" }, null)).toBe(true);
  expect(shownOnCard({ type: "checkbox" }, undefined)).toBe(true);
  expect(shownOnCard({ type: "text" }, "")).toBe(false);
  expect(shownOnCard({ type: "multi_select" }, [])).toBe(false);
  expect(shownOnCard({ type: "number" }, 0)).toBe(true);
});
