import { describe, expect, it } from "vitest";
import { readButtonConfig, savingApproves } from "../src/buttons/buttonConfig";

describe("readButtonConfig", () => {
  const known = { label: "Add", steps: [], form: { title: "New", fields: [{ id: "a", label: "A", type: "text" }] } };

  it("reads known settings, and gives a new button empty ones", () => {
    expect(readButtonConfig(known)).toMatchObject({ unreadable: false, config: { label: "Add" } });
    expect(readButtonConfig(null)).toMatchObject({ unreadable: false, config: { label: "" } });
  });

  it("keeps the label of settings written by a newer version and marks them unreadable", () => {
    const newer = { ...known, form: { title: "New", fields: [{ id: "a", label: "A", type: "hologram" }] } };
    expect(readButtonConfig(newer)).toMatchObject({ unreadable: true, config: { label: "Add", steps: [] } });
  });
});

describe("saving a button with a public link", () => {
  const link = { paused: false, author: { id: "me" } };
  it("approves it only when it ran with your rights and was still open", () => {
    expect(savingApproves(link, "me")).toBe(true);
    expect(savingApproves({ ...link, paused: true }, "me")).toBe(false);
    expect(savingApproves({ ...link, author: { id: "someone else" } }, "me")).toBe(false);
    expect(savingApproves({ ...link, author: null }, undefined)).toBe(false);
    expect(savingApproves(null, "me")).toBe(false);
  });
});
