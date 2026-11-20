import { useState, type FocusEvent } from "react";

/** How long a new inline field keeps its focus: a double-click's first click opens its target, which then takes focus. */
export const FOCUS_SETTLE_MS = 500;

/**
 * The blur handler of an inline field that appears on a double-click. A blur in the field's first moments takes the
 * focus back instead of leaving, so the opened space or tab cannot close the field; a later blur calls `leave`.
 */
export function useSettlingBlur(leave: () => void): (e: FocusEvent<HTMLElement>) => void {
  const [shownAt] = useState(() => Date.now());
  return (e) => {
    if (Date.now() - shownAt >= FOCUS_SETTLE_MS) return leave();
    const field = e.currentTarget;
    requestAnimationFrame(() => field.focus());
  };
}
