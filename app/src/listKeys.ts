import type { KeyboardEvent } from "react";

const STEPS: Partial<Record<string, (count: number, at: number) => number>> = {
  ArrowDown: (count, at) => (at < 0 ? 0 : Math.min(count - 1, at + 1)),
  ArrowUp: (_count, at) => (at < 0 ? 0 : Math.max(0, at - 1)),
  Home: () => 0,
  End: (count) => count - 1,
};

/** The row that a key moves to in a list of `count` rows, from row `at` (-1 when no row has focus), or null for another key. */
export function stepIndex(count: number, at: number, key: string): number | null {
  const step = STEPS[key];
  return step && count > 0 ? step(count, at) : null;
}

const typing = (el: Element | null): boolean => !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT");

/**
 * Up, Down, Home and End move the focus between the `[data-nav]` rows inside the element that handles the key, in
 * the order of the page. In a text field only Down acts: it leaves the field for the first row.
 */
export function onListKey(e: KeyboardEvent<HTMLElement>): void {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const target = e.target as HTMLElement;
  if (typing(target) && e.key !== "ArrowDown") return;
  const rows = [...e.currentTarget.querySelectorAll<HTMLElement>("[data-nav]")];
  const next = stepIndex(rows.length, typing(target) ? -1 : rows.findIndex((r) => r === target || r.contains(target)), e.key);
  if (next === null) return;
  e.preventDefault();
  rows[next].focus();
  rows[next].scrollIntoView({ block: "nearest" });
}
