import { afterEach, describe, expect, it, vi } from "vitest";
import type React from "react";
import { focusOnOpen, keepEditorUnfocused } from "../src/lib/mobile";

/**
 * A press inside an editor, with the parts of the DOM the handler reads. `region` is what the target sits in (a
 * non-editable block, or the editable text of the page); `field` is the text field found above the target, if any:
 * inside the block, or the editor around it, which is a contenteditable too and is above every block.
 */
function press(opts: { coarse: boolean; region?: "block" | "text"; field?: "inside" | "editor" | null }) {
  vi.stubGlobal("window", { matchMedia: () => ({ matches: opts.coarse }) });
  const field = {};
  const block = { getAttribute: () => (opts.region === "text" ? "true" : "false"), contains: (el: unknown) => opts.field === "inside" && el === field };
  const target = { closest: (selector: string) => (selector === "[contenteditable]" ? block : opts.field ? field : null) };
  const preventDefault = vi.fn();
  keepEditorUnfocused({ target, currentTarget: {}, preventDefault } as unknown as MouseEvent);
  return preventDefault;
}

describe("keepEditorUnfocused", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("keeps the editor from taking the focus when a card, a button or a link of a block is pressed on a touch screen", () => {
    expect(press({ coarse: true, field: null })).toHaveBeenCalled();
  });

  it("leaves a text field of the block alone", () => {
    expect(press({ coarse: true, field: "inside" })).not.toHaveBeenCalled();
  });

  it("is not stopped by the editor around the block, which is a contenteditable too", () => {
    expect(press({ coarse: true, field: "editor" })).toHaveBeenCalled();
  });

  it("leaves the text of the page alone", () => {
    expect(press({ coarse: true, region: "text", field: null })).not.toHaveBeenCalled();
  });

  it("does nothing with a mouse", () => {
    expect(press({ coarse: false, field: null })).not.toHaveBeenCalled();
  });
});

describe("focusOnOpen", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("focuses the field of a menu with a mouse, not on a touch screen", () => {
    vi.stubGlobal("window", { matchMedia: (q: string) => ({ matches: q === "(hover: hover)" }) });
    expect(focusOnOpen()).toBe(true);
    vi.stubGlobal("window", { matchMedia: () => ({ matches: false }) });
    expect(focusOnOpen()).toBe(false);
  });
});
