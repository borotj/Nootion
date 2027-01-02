import { useEffect, useRef, useState, useSyncExternalStore } from "react";

function useMedia(query: string): boolean {
  const media = window.matchMedia(query);
  return useSyncExternalStore(
    (onChange) => {
      media.addEventListener("change", onChange);
      return () => media.removeEventListener("change", onChange);
    },
    () => media.matches,
  );
}

/** Phone-sized screen: the sidebar becomes a drawer and database tables show as cards. */
export const useIsMobile = () => useMedia("(max-width: 767px)");

/** Touch screen without a mouse: no hover, so actions shown on hover stay visible. */
export const useIsTouch = () => useMedia("(hover: none) and (pointer: coarse)");

/**
 * For a press inside an editor (a page, a row's body): on a touch screen, a press on anything inside a block that
 * isn't text (a database, a calendar, a button, a widget) and that isn't a text field would otherwise hand the focus
 * to the editor around the block, buttons, links and checkboxes included (Safari does not focus them, so the focus
 * goes to the nearest focusable ancestor). The press is part of the tap, so the phone opens its keyboard and selects
 * text under whatever the tap opens. The click still happens.
 *
 * A native listener on purpose: a block is rendered through a React portal, whose events bubble to the component
 * that renders the editor's portals, not to the element around the editor, so a React handler there never sees them.
 */
const TEXT_ENTRY = "textarea, select, [contenteditable='true'], input:not([type='checkbox'], [type='radio'], [type='button'], [type='submit'], [type='reset'])";

export function keepEditorUnfocused(e: MouseEvent) {
  if (!window.matchMedia("(pointer: coarse)").matches) return;
  const target = e.target as HTMLElement;
  // Only inside a block: the text of the page is the editor's own.
  const block = target.closest?.("[contenteditable]");
  if (block?.getAttribute("contenteditable") !== "false") return;
  // A text field of the block takes the focus; the editor around it is a contenteditable too, so it doesn't count.
  const field = target.closest?.(TEXT_ENTRY);
  if (field && block.contains(field)) return;
  e.preventDefault();
}

/** Ref for the element around an editor: applies `keepEditorUnfocused` to the presses inside it. */
export function useKeepEditorUnfocused(capture = false) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    el?.addEventListener("mousedown", keepEditorUnfocused, capture);
    return () => el?.removeEventListener("mousedown", keepEditorUnfocused, capture);
  }, [capture]);
  return ref;
}

/**
 * Whether a text field opened by a tap on a button (a menu's search, a name) takes the focus at once: not on a
 * touch screen, where the keyboard would pop up over the list the menu is for.
 */
export const focusOnOpen = () => !!window.matchMedia?.("(hover: hover)").matches;

/** Distance between the bottom of the window and the top of the on-screen keyboard. */
export function useKeyboardInset() {
  const [inset, setInset] = useState(0);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const update = () => setInset(Math.max(0, window.innerHeight - vv.height - vv.offsetTop));
    update();
    vv.addEventListener("resize", update);
    vv.addEventListener("scroll", update);
    return () => {
      vv.removeEventListener("resize", update);
      vv.removeEventListener("scroll", update);
    };
  }, []);
  return inset;
}
