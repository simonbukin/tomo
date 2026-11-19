import { filterSpaces, valueLabel, type HomeContext } from "./homeQuery";
import { ALL_VIEW, DEFAULT_PROPERTIES, HOME_PROPERTIES, NEEDS_VIEW } from "./uiState";
import type { HomeChip, HomeOptions, HomeProperty, HomeView, Worktree } from "./types";

/** The views every Home has, before the saved ones: every space, and the spaces that wait for you or stopped. */
export const BUILTIN_VIEWS: readonly HomeView[] = [
  { id: ALL_VIEW, name: "All", chips: [], group: "state", order: "recent", properties: [...DEFAULT_PROPERTIES] },
  { id: NEEDS_VIEW, name: "Needs you", chips: [{ field: "state", negate: false, values: ["waiting", "exited"] }], group: "state", order: "recent", properties: [...DEFAULT_PROPERTIES] },
];

export const homeViews = (o: Pick<HomeOptions, "views">): HomeView[] => [...BUILTIN_VIEWS, ...o.views];

export const isBuiltin = (id: string): boolean => BUILTIN_VIEWS.some((v) => v.id === id);

export const selectedView = (o: Pick<HomeOptions, "views" | "view">): HomeView => homeViews(o).find((v) => v.id === o.view) ?? BUILTIN_VIEWS[0];

/**
 * The name on a view's tab. A view with no name, such as a repo page of the old Home, is named after its one value:
 * `tomo`, `#sidebar`, `On jimbo`.
 */
export function viewTitle(view: HomeView, list: readonly Worktree[], ctx: HomeContext): string {
  if (view.name) return view.name;
  const [chip] = view.chips;
  if (view.chips.length !== 1 || chip.values.length !== 1 || chip.negate) return "Untitled";
  const label = valueLabel(chip.field, chip.values[0], list, ctx);
  return chip.field === "machine" ? `On ${label}` : label;
}

/** Home showing a view: its chips, grouping, order and properties. The search, layout and toggles stay. */
export function openView(o: HomeOptions, id: string): HomeOptions {
  const view = homeViews(o).find((v) => v.id === id);
  return view ? { ...o, view: view.id, chips: view.chips.map((c) => ({ ...c, values: [...c.values] })), group: view.group, order: view.order, properties: [...view.properties] } : o;
}

const sameChips = (a: readonly HomeChip[], b: readonly HomeChip[]): boolean => JSON.stringify(a) === JSON.stringify(b);

/** True when the chips or the display differ from the selected view. */
export function viewEdited(o: HomeOptions): boolean {
  const v = selectedView(o);
  return !sameChips(o.chips, v.chips) || o.group !== v.group || o.order !== v.order || o.properties.join() !== v.properties.join();
}

const slug = (name: string): string =>
  name
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-|-$/g, "") || "view";

/** A new view id from a name, that no view has yet. */
export function newViewId(name: string, taken: readonly string[]): string {
  const base = `v-${slug(name)}`;
  const free = (n: number): string => (taken.includes(n === 1 ? base : `${base}-${n}`) ? free(n + 1) : n === 1 ? base : `${base}-${n}`);
  return free(1);
}

/** Home after "Save as view": a new tab with the chips, grouping, order and properties, and that tab selected. */
export function saveView(o: HomeOptions, name: string): HomeOptions {
  const id = newViewId(name, homeViews(o).map((v) => v.id));
  const view: HomeView = { id, name: name.trim(), chips: o.chips, group: o.group, order: o.order, properties: o.properties };
  return { ...o, view: id, views: [...o.views, view] };
}

export function renameView(o: HomeOptions, id: string, name: string): HomeOptions {
  return { ...o, views: o.views.map((v) => (v.id === id ? { ...v, name: name.trim() } : v)) };
}

/** Home after a saved view is deleted. When it was selected, All is. */
export function deleteView(o: HomeOptions, id: string): HomeOptions {
  const rest = { ...o, views: o.views.filter((v) => v.id !== id) };
  return o.view === id ? openView(rest, ALL_VIEW) : rest;
}

/** The count on a view's tab: the spaces its chips leave, before any search. */
export function viewCount(list: readonly Worktree[], view: HomeView, showArchived: boolean, ctx: HomeContext): number {
  return filterSpaces(list, { chips: view.chips, query: "", showArchived }, ctx).length;
}

/** A suggested name for a new view: the values of its chips, such as `waiting, tomo`. */
export function suggestedName(chips: readonly HomeChip[], list: readonly Worktree[], ctx: HomeContext): string {
  const words = chips.flatMap((c) => c.values.map((v) => `${c.negate ? "not " : ""}${valueLabel(c.field, v, list, ctx)}`));
  return words.length > 0 ? words.slice(0, 3).join(", ") : "New view";
}

/** What a key does on Home when no field has the focus. */
export type HomeKey = { kind: "search" | "filter" | "clear" | "next" | "prev" | "select" } | { kind: "view"; index: number };

export function homeKey(key: string, shift: boolean): HomeKey | null {
  if (/^[1-9]$/.test(key) && !shift) return { kind: "view", index: Number(key) - 1 };
  const lower = key.toLowerCase();
  if (lower === "f") return { kind: shift ? "clear" : "filter" };
  if (shift) return null;
  const plain: Record<string, HomeKey["kind"]> = { "/": "search", j: "next", k: "prev", x: "select" };
  const kind = plain[lower];
  return kind ? ({ kind } as HomeKey) : null;
}

const COLUMN: Record<HomeProperty, string | null> = { repo: null, branch: "minmax(0, 1.3fr)", agents: "56px", pr: "56px", ticket: "72px", tags: "minmax(0, 1fr)", town: "minmax(0, 0.6fr)", diff: "84px", machine: "92px", active: "36px" };

/** The order of the columns of a Home row. The repo has no column: it sits quietly after the name. */
export const COLUMN_ORDER: readonly HomeProperty[] = ["branch", "agents", "pr", "ticket", "tags", "town", "diff", "machine", "active"];

/** The grid of a Home row: the state, the tile, the name, then one fixed column for each property that shows. */
export const listColumns = (properties: readonly HomeProperty[]): string =>
  ["16px", "20px", "minmax(150px, 1.1fr)", ...COLUMN_ORDER.filter((p) => properties.includes(p)).map((p) => COLUMN[p] ?? "")].filter(Boolean).join(" ");

export const PROPERTY_LABEL: Record<HomeProperty, string> = { repo: "Repo", branch: "Branch", agents: "Agents", pr: "PR", tags: "Tags", machine: "Machine", active: "Last active", town: "Town", ticket: "Ticket", diff: "Diff" };

/** A property is on or off; the columns keep the fixed order of `HOME_PROPERTIES`, whatever order they were picked in. */
export const toggleProperty = (on: readonly HomeProperty[], p: HomeProperty): HomeProperty[] => HOME_PROPERTIES.filter((x) => (x === p ? !on.includes(p) : on.includes(x)));
