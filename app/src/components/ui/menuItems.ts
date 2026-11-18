import type { MenuItem } from "./menu";

/** Drops separators at the ends and runs of separators, so a list can leave out items without fixing its dividers. */
export function tidySeparators(items: MenuItem[]): MenuItem[] {
  const isSep = (it: MenuItem | undefined) => !!it && "separator" in it;
  const kept = items.filter((it, i) => !isSep(it) || !isSep(items[i + 1]));
  const start = kept.findIndex((it) => !isSep(it));
  const end = kept.length - [...kept].reverse().findIndex((it) => !isSep(it));
  return start < 0 ? [] : kept.slice(start, end);
}
