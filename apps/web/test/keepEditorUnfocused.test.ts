import { afterEach, describe, expect, it, vi } from "vitest";
import type React from "react";
import { keepEditorUnfocused } from "../src/lib/mobile";

/**
 * A press inside a block, with the parts of the DOM the handler reads: `field` is the text field found above the
 * target, if any (inside the block or in the editor around it), and `inBlock` tells whether the target is in the block.
 */
function press(opts: { coarse: boolean; field?: "inside" | "outside" | null; inBlock?: boolean }) {
  vi.stubGlobal("window", { matchMedia: () => ({ matches: opts.coarse }) });
  const field = {};
  const target = { closest: () => (opts.field ? field : null) };
  const preventDefault = vi.fn();
  const event = {
    target,
    currentTarget: { contains: (el: unknown) => (el === target ? opts.inBlock !== false : opts.field === "inside" && el === field) },
    preventDefault,
  } as unknown as React.MouseEvent;
  keepEditorUnfocused(event);
  return preventDefault;
}

describe("keepEditorUnfocused", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("keeps the editor around a block from taking the focus when a card, a button or a link is pressed on a touch screen", () => {
    expect(press({ coarse: true, field: null })).toHaveBeenCalled();
  });

  it("leaves a text field of the block alone", () => {
    expect(press({ coarse: true, field: "inside" })).not.toHaveBeenCalled();
  });

  it("is not stopped by the editor around the block, which is a contenteditable too", () => {
    expect(press({ coarse: true, field: "outside" })).toHaveBeenCalled();
  });

  it("leaves a press coming from a menu rendered outside the block alone", () => {
    expect(press({ coarse: true, field: "inside", inBlock: false })).not.toHaveBeenCalled();
  });

  it("does nothing with a mouse", () => {
    expect(press({ coarse: false, field: null })).not.toHaveBeenCalled();
  });
});
