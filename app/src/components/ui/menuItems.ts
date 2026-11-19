import type { KeyboardEvent } from "react";
import type { MenuItem } from "./menu";

/** Drops separators at the ends and runs of separators, so a list can leave out items without fixing its dividers. */
export function tidySeparators(items: MenuItem[]): MenuItem[] {
  const isSep = (it: MenuItem | undefined) => !!it && "separator" in it;
  const kept = items.filter((it, i) => !isSep(it) || !isSep(items[i + 1]));
  const start = kept.findIndex((it) => !isSep(it));
  const end = kept.length - [...kept].reverse().findIndex((it) => !isSep(it));
  return start < 0 ? [] : kept.slice(start, end);
}

/** Spread on a `DropdownMenuTrigger` that also opens on a rest: 150 ms in, and a 120 ms grace to cross the gap. */
export const HOVER_OPEN = { openOnHover: true, delay: 150, closeDelay: 120 } as const;

/** Picks the item whose `accel` is the pressed key. A submenu has its own popup, so it only sees its own keys. */
export function pickByKey(e: KeyboardEvent<HTMLElement>): void {
  if (e.metaKey || e.ctrlKey || e.altKey || e.key.length !== 1) return;
  const key = e.key.toLowerCase();
  const item = [...e.currentTarget.querySelectorAll<HTMLElement>("[data-accel]")].find((el) => el.dataset.accel === key && !el.hasAttribute("data-disabled"));
  if (!item) return;
  e.preventDefault();
  e.stopPropagation();
  item.click();
}
