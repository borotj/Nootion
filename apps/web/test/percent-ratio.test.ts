import { describe, expect, it } from "vitest";
import type { DatabaseProperty } from "@nootion/shared";
import { formatCalc, formatNumber, numberFormatOf } from "../src/database/format";

const formula = (formulaFormat?: string) => ({ id: "f", name: "Share", type: "formula", config: formulaFormat ? { formulaFormat } : {} }) as unknown as DatabaseProperty;
const percent = { id: "p", name: "Done", type: "percent", config: {} } as unknown as DatabaseProperty;

describe("formula number formats", () => {
  it("shows a ratio formula as a percentage without scaling it twice", () => {
    expect(formatNumber(0.25, numberFormatOf(formula("percent_ratio")))).toMatch(/^25\s?%$/);
    expect(formatCalc({ kind: "number", value: 0.5 }, formula("percent_ratio"))).toMatch(/^50\s?%$/);
  });
  it("keeps the 0–100 scale of percent formulas and percent columns", () => {
    expect(formatNumber(25, numberFormatOf(formula("percent")))).toMatch(/^25\s?%$/);
    expect(formatNumber(25, percent)).toMatch(/^25\s?%$/);
    expect(formatNumber(0.25, numberFormatOf(formula()))).toBe("0.25");
  });
});
