import { useSyncExternalStore } from "react";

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
 * For a press inside a block of a page (a database, a calendar): on a touch screen, a press that isn't on a text field
 * would otherwise hand the focus to the editor around the block, and a button, a link or a checkbox is no exception
 * (Safari does not focus them, so the focus goes to the nearest focusable ancestor). The press is part of the tap, so
 * the phone opens its keyboard and selects text under whatever the tap opens. The click still happens.
 */
const TEXT_ENTRY = "textarea, select, [contenteditable='true'], input:not([type='checkbox'], [type='radio'], [type='button'], [type='submit'], [type='reset'])";

export function keepEditorUnfocused(e: React.MouseEvent) {
  if (!window.matchMedia("(pointer: coarse)").matches) return;
  const target = e.target as HTMLElement;
  // From a menu or popover rendered outside the block (React still delivers it here): not ours.
  if (!e.currentTarget.contains(target)) return;
  // Only what is inside the block: the editor around it is a contenteditable too.
  const field = target.closest?.(TEXT_ENTRY);
  if (field && e.currentTarget.contains(field)) return;
  e.preventDefault();
}
