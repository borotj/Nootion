import { afterEach, describe, expect, it, vi } from "vitest";
import type React from "react";
import { keepEditorUnfocused } from "../src/lib/mobile";

/** A press inside a block, with the parts of the DOM the handler reads: the control found above the target, if any. */
function press(opts: { coarse: boolean; control?: "inside" | "outside" | null }) {
  vi.stubGlobal("window", { matchMedia: () => ({ matches: opts.coarse }) });
  const control = {};
  const preventDefault = vi.fn();
  const event = {
    target: { closest: () => (opts.control ? control : null) },
    currentTarget: { contains: (el: unknown) => opts.control === "inside" && el === control },
    preventDefault,
  } as unknown as React.MouseEvent;
  keepEditorUnfocused(event);
  return preventDefault;
}

describe("keepEditorUnfocused", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("keeps the editor around a block from taking the focus when a card is tapped on a touch screen", () => {
    expect(press({ coarse: true, control: null })).toHaveBeenCalled();
  });

  it("leaves a field, a button or a link of the block alone", () => {
    expect(press({ coarse: true, control: "inside" })).not.toHaveBeenCalled();
  });

  it("is not stopped by the editor around the block, which is a contenteditable too", () => {
    expect(press({ coarse: true, control: "outside" })).toHaveBeenCalled();
  });

  it("does nothing with a mouse", () => {
    expect(press({ coarse: false, control: null })).not.toHaveBeenCalled();
  });
});
