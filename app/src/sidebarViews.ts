import { valueLabel, type HomeContext } from "./homeQuery";
import { newViewId } from "./homeScope";
import { SIDEBAR_ALL_VIEW, SIDEBAR_PROPERTIES } from "./uiState";
import type { HomeChip, SidebarDisplay, SidebarSort, SidebarView, Worktree } from "./types";

/** The views every sidebar has, before the saved ones. */
export const SIDEBAR_BUILTIN_VIEWS: readonly SidebarView[] = [
  { id: SIDEBAR_ALL_VIEW, name: "All spaces", chips: [], group: "machine", properties: [...SIDEBAR_PROPERTIES] },
  { id: "working", name: "Working", chips: [{ field: "state", negate: false, values: ["working"] }], group: "machine", sort: "recent", properties: [...SIDEBAR_PROPERTIES] },
  { id: "by-repo", name: "By repo", chips: [], group: "repo", properties: ["branch", "agents", "status"] },
  { id: "by-state", name: "By state", chips: [], group: "state", sort: "recent", properties: ["agents", "status"] },
];

export const sidebarViews = (d: Pick<SidebarDisplay, "views">): SidebarView[] => [...SIDEBAR_BUILTIN_VIEWS, ...d.views];

const viewOf = (d: Pick<SidebarDisplay, "views" | "view">): SidebarView => sidebarViews(d).find((v) => v.id === d.view) ?? SIDEBAR_BUILTIN_VIEWS[0];

/** The display, and the order when the view has one, after picking a view. The switches stay as they are. */
export function openSidebarView(d: SidebarDisplay, id: string): { sidebar: SidebarDisplay; sidebarSort?: SidebarSort } | null {
  const v = sidebarViews(d).find((x) => x.id === id);
  if (!v) return null;
  const sidebar = { ...d, view: v.id, chips: v.chips.map((c) => ({ ...c, values: [...c.values] })), group: v.group, properties: [...v.properties] };
  return v.sort ? { sidebar, sidebarSort: v.sort } : { sidebar };
}

const sameChips = (a: readonly HomeChip[], b: readonly HomeChip[]): boolean => JSON.stringify(a) === JSON.stringify(b);

/** True when the chips, grouping, order or properties differ from the view the display started from. */
export function sidebarViewEdited(d: SidebarDisplay, sort: SidebarSort): boolean {
  const v = viewOf(d);
  return !sameChips(d.chips, v.chips) || d.group !== v.group || (v.sort !== undefined && sort !== v.sort) || d.properties.join() !== v.properties.join();
}

const chipWords = (chips: readonly HomeChip[], list: readonly Worktree[], ctx: HomeContext): string[] =>
  chips.flatMap((c) => c.values.map((v) => `${c.negate ? "not " : ""}${valueLabel(c.field, v, list, ctx)}`));

const GROUP_WORD: Record<SidebarDisplay["group"], string> = { machine: "machine", repo: "repo", state: "state", tag: "tag", none: "nothing" };

/**
 * The name on the view button. An unchanged view shows its own name. A changed one is named after what it shows:
 * its filter values, such as `Claude, tomo`, or the view it started from with the new grouping.
 */
export function sidebarViewName(d: SidebarDisplay, sort: SidebarSort, list: readonly Worktree[], ctx: HomeContext): string {
  const v = viewOf(d);
  if (!sidebarViewEdited(d, sort)) return v.name;
  const words = chipWords(d.chips, list, ctx);
  const named = words.slice(0, 3).join(", ");
  if (named) return named.charAt(0).toUpperCase() + named.slice(1);
  return d.group !== v.group ? `${v.name} by ${GROUP_WORD[d.group]}` : v.name;
}

/** The display after "Save as view": a new saved view with the current chips, grouping, order and properties. */
export function saveSidebarView(d: SidebarDisplay, sort: SidebarSort, name: string): SidebarDisplay {
  const id = newViewId(name, sidebarViews(d).map((v) => v.id));
  const view: SidebarView = { id, name: name.trim(), chips: d.chips, group: d.group, sort, properties: d.properties };
  return { ...d, view: id, views: [...d.views, view] };
}

/** The display after a saved view is deleted. When it was the current view, the display keeps showing what it showed. */
export function deleteSidebarView(d: SidebarDisplay, id: string): SidebarDisplay {
  return { ...d, view: d.view === id ? SIDEBAR_ALL_VIEW : d.view, views: d.views.filter((v) => v.id !== id) };
}
