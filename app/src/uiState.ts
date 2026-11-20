import { defaultAppearance, sanitizeAppearance } from "./appearance";
import { START_WITH, type CoreSection, type HomeChip, type HomeField, type HomeGroup, type HomeOptions, type HomeOrder, type HomeProperty, type HomeView, type Id, type SidebarDisplay, type SidebarMode, type SidebarProperty, type SidebarSort, type SidebarView, type UiState } from "./types";

export const HOME_PROPERTIES: readonly HomeProperty[] = ["repo", "branch", "agents", "pr", "tags", "machine", "active", "town", "ticket", "diff"];

export const DEFAULT_PROPERTIES: readonly HomeProperty[] = ["repo", "branch", "agents", "pr", "tags", "machine", "active"];

/** The view that shows every space. It and "Needs you" are built in; the person saves the rest. */
export const ALL_VIEW = "all";
export const NEEDS_VIEW = "needs";

export const defaultHome: HomeOptions = { query: "", view: ALL_VIEW, chips: [], group: "state", order: "recent", properties: [...DEFAULT_PROPERTIES], layout: "list", showArchived: false, showEmpty: false, views: [], collapsed: [] };

export const SIDEBAR_PROPERTIES: readonly SidebarProperty[] = ["repo", "branch", "agents", "status"];

export const SIDEBAR_ALL_VIEW = "all";

export const defaultSidebar: SidebarDisplay = { view: SIDEBAR_ALL_VIEW, chips: [], group: "machine", properties: [...SIDEBAR_PROPERTIES], showMain: true, inboxOnTop: true, pinnedOnTop: true, views: [] };

export const defaultUi: UiState = { view: "home", activeWorktreeId: null, leftMode: "open", rightMode: "open", leftWidth: 280, rightWidth: 290, rightSection: null, sidebarSort: "name", showMain: false, showArchivedInSidebar: false, closedSections: ["processes", "sessions"], foldedGroups: [], hiddenRepos: [], showHiddenRepos: false, home: defaultHome, manualOrder: {}, pinned: [], appearance: defaultAppearance, paletteRecent: [], homeSeenMs: null, startWith: "terminal", sidebar: defaultSidebar };

export const SIDEBAR_MIN_WIDTH = 180;
export const SIDEBAR_MAX_WIDTH = 480;

const MODES: readonly SidebarMode[] = ["open", "minimal", "closed"];
const CORE_SECTIONS: readonly CoreSection[] = ["review", "git", "changes", "processes", "sessions"];
const CORE_VIEWS: readonly string[] = ["home", "worktree", "settings"];
const SORTS: readonly SidebarSort[] = ["name", "recent", "created", "attention", "manual"];
const HOME_FIELDS: readonly HomeField[] = ["state", "agent", "repo", "tag", "machine", "pr", "branch", "active", "archived"];
const HOME_GROUPS: readonly HomeGroup[] = ["state", "repo", "tag", "machine", "none"];
const HOME_ORDERS: readonly HomeOrder[] = ["recent", "created", "name"];
const SIDEBAR_BUILTIN_IDS: readonly string[] = [SIDEBAR_ALL_VIEW, "working", "by-repo", "by-state"];
const TAG_KINDS_BEFORE_TAGS = ["project", "state"];

const record = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const oneOf = <T extends string>(allowed: readonly T[], value: unknown, fallback: T): T => (allowed.includes(value as T) ? (value as T) : fallback);
const bool = (v: unknown, fallback: boolean): boolean => (typeof v === "boolean" ? v : fallback);
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const width = (v: unknown, fallback: number): number => (typeof v === "number" && Number.isFinite(v) ? Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, Math.round(v))) : fallback);

const sidebarMode = (mode: unknown, legacyOpen: unknown): SidebarMode => (MODES.includes(mode as SidebarMode) ? (mode as SidebarMode) : legacyOpen === false ? "closed" : "open");

const stringLists = (v: unknown): Record<string, Id[]> =>
  Object.fromEntries(Object.entries(record(v)).filter(([, x]) => Array.isArray(x)).map(([k, x]) => [k, strings(x)]));

const chips = (v: unknown): HomeChip[] =>
  (Array.isArray(v) ? v : [])
    .map(record)
    .filter((c) => HOME_FIELDS.includes(c.field as HomeField))
    .map((c) => ({ field: c.field as HomeField, negate: c.negate === true, values: [...new Set(strings(c.values).filter((x) => x !== ""))] }))
    .filter((c, i, all) => c.values.length > 0 && all.findIndex((x) => x.field === c.field) === i);

/** A filter of the old Home, as the field and value of a chip. */
function legacyFilter(f: Record<string, unknown>): { field: HomeField; value: string } | null {
  const kind = TAG_KINDS_BEFORE_TAGS.includes(f.kind as string) ? "tag" : f.kind;
  const value = typeof f.value === "string" ? f.value : "";
  if (!value) return null;
  switch (kind) {
    case "repo":
    case "tag":
      return { field: kind, value };
    case "agent":
      return { field: "state", value };
    case "archived":
      return { field: "archived", value };
    case "attention":
      return { field: "state", value: "waiting" };
    default:
      return null;
  }
}

const legacyChips = (v: unknown): HomeChip[] =>
  (Array.isArray(v) ? v : [])
    .map(record)
    .map(legacyFilter)
    .filter((f): f is { field: HomeField; value: string } => f !== null)
    .reduce<HomeChip[]>((all, f) => {
      const at = all.findIndex((c) => c.field === f.field);
      if (at < 0) return [...all, { field: f.field, negate: false, values: [f.value] }];
      return all.map((c, i) => (i === at && !c.values.includes(f.value) ? { ...c, values: [...c.values, f.value] } : c));
    }, []);

const properties = (v: unknown): HomeProperty[] => (Array.isArray(v) ? HOME_PROPERTIES.filter((p) => v.includes(p)) : [...DEFAULT_PROPERTIES]);

const homeView = (v: unknown): HomeView | null => {
  const h = record(v);
  if (typeof h.id !== "string" || !h.id || h.id === ALL_VIEW || h.id === NEEDS_VIEW) return null;
  return {
    id: h.id,
    name: typeof h.name === "string" ? h.name : "",
    chips: chips(h.chips),
    group: oneOf(HOME_GROUPS, h.group, defaultHome.group),
    order: oneOf(HOME_ORDERS, h.order, defaultHome.order),
    properties: properties(h.properties),
  };
};

const sidebarProperties = (v: unknown): SidebarProperty[] => (Array.isArray(v) ? SIDEBAR_PROPERTIES.filter((p) => v.includes(p)) : [...SIDEBAR_PROPERTIES]);

const sidebarView = (v: unknown): SidebarView | null => {
  const s = record(v);
  if (typeof s.id !== "string" || !s.id.startsWith("v-") || typeof s.name !== "string" || !s.name.trim()) return null;
  return { id: s.id, name: s.name, chips: chips(s.chips), group: oneOf(HOME_GROUPS, s.group, "machine"), sort: oneOf(SORTS, s.sort, "name"), properties: sidebarProperties(s.properties) };
};

function sanitizeSidebar(v: unknown): SidebarDisplay {
  const s = record(v);
  const views = (Array.isArray(s.views) ? s.views : []).map(sidebarView).filter((x): x is SidebarView => x !== null).filter((x, i, all) => all.findIndex((y) => y.id === x.id) === i);
  return {
    view: typeof s.view === "string" && views.some((x) => x.id === s.view) ? s.view : oneOf(SIDEBAR_BUILTIN_IDS, s.view, defaultSidebar.view),
    chips: chips(s.chips),
    group: oneOf(HOME_GROUPS, s.group, defaultSidebar.group),
    properties: sidebarProperties(s.properties),
    showMain: bool(s.showMain, defaultSidebar.showMain),
    inboxOnTop: bool(s.inboxOnTop, defaultSidebar.inboxOnTop),
    pinnedOnTop: bool(s.pinnedOnTop, defaultSidebar.pinnedOnTop),
    views,
  };
}

/** The repo or tag page of the old Home, as a saved view. Its name is empty: Home names it after its one value. */
const legacyScopeView = (v: unknown): HomeView | null => {
  const s = record(v);
  const chip = (field: HomeField, value: unknown): HomeView | null =>
    typeof value === "string" && value ? { id: `${field}-${value}`, name: "", chips: [{ field, negate: false, values: [value] }], group: "state", order: "recent", properties: [...DEFAULT_PROPERTIES] } : null;
  if (s.kind === "repo") return chip("repo", s.repoId);
  if (s.kind === "tag") return chip("tag", s.tag);
  if (s.kind === "project") return chip("tag", s.project);
  return null;
};

const LAYOUTS = ["list", "board"] as const;

function sanitizeHome(v: unknown): HomeOptions {
  const h = record(v);
  const legacyLayout = LAYOUTS.includes(h.view as (typeof LAYOUTS)[number]);
  const scoped = legacyScopeView(h.scope);
  const saved = (Array.isArray(h.views) ? h.views : []).map(homeView).filter((x): x is HomeView => x !== null);
  const views = [...saved, ...(scoped && !saved.some((x) => x.id === scoped.id) ? [scoped] : [])].filter((x, i, all) => all.findIndex((y) => y.id === x.id) === i);
  const viewId = scoped ? scoped.id : typeof h.view === "string" && !legacyLayout && (h.view === ALL_VIEW || h.view === NEEDS_VIEW || views.some((x) => x.id === h.view)) ? h.view : ALL_VIEW;
  const own = scoped ? scoped.chips : "chips" in h ? chips(h.chips) : legacyChips(h.filters);
  return {
    ...defaultHome,
    query: typeof h.query === "string" ? h.query : "",
    view: viewId,
    chips: scoped ? [...own, ...legacyChips(h.filters).filter((c) => !own.some((x) => x.field === c.field))] : own,
    group: oneOf(HOME_GROUPS, h.group, defaultHome.group),
    order: oneOf(HOME_ORDERS, h.order ?? h.sort, defaultHome.order),
    properties: properties(h.properties),
    layout: oneOf(LAYOUTS, legacyLayout ? h.view : h.layout, defaultHome.layout),
    showArchived: bool(h.showArchived, defaultHome.showArchived),
    showEmpty: bool(h.showEmpty, defaultHome.showEmpty),
    views,
    collapsed: strings(h.collapsed),
  };
}

/**
 * UI state read back from the daemon with every known field checked. Unknown keys pass through untouched.
 * A missing active worktree keeps its id: a snapshot taken before discovery finishes must not erase it.
 * Fields that older versions saved and that nothing reads are dropped: the sidebar's lens, folds and repository
 * order, and the right panel's folds, so Processes and Sessions start closed.
 */
export function sanitizeUi(saved: unknown, worktreeIds: readonly Id[], addonViewIds: readonly string[] = [], addonSectionIds: readonly string[] = []): UiState {
  const { leftOpen, rightOpen, modsOn, lens, collapsedRepos, repoOrder, collapsedSections, ...s } = record(saved);
  const activeWorktreeId = typeof s.activeWorktreeId === "string" ? s.activeWorktreeId : null;
  const view = oneOf([...CORE_VIEWS, ...addonViewIds], s.view, defaultUi.view);
  return {
    ...defaultUi,
    ...(s as Partial<UiState>),
    view: view === "worktree" && !(activeWorktreeId && worktreeIds.includes(activeWorktreeId)) ? "home" : view,
    activeWorktreeId,
    leftMode: sidebarMode(s.leftMode, leftOpen),
    rightMode: sidebarMode(s.rightMode, rightOpen),
    leftWidth: width(s.leftWidth, defaultUi.leftWidth),
    rightWidth: width(s.rightWidth, defaultUi.rightWidth),
    rightSection: typeof s.rightSection === "string" && [...CORE_SECTIONS, ...addonSectionIds].includes(s.rightSection) ? s.rightSection : null,
    sidebarSort: oneOf(SORTS, s.sidebarSort, defaultUi.sidebarSort),
    showMain: bool(s.showMain, defaultUi.showMain),
    showArchivedInSidebar: bool(s.showArchivedInSidebar, defaultUi.showArchivedInSidebar),
    closedSections: Array.isArray(s.closedSections) ? strings(s.closedSections) : defaultUi.closedSections,
    hiddenRepos: strings(s.hiddenRepos),
    showHiddenRepos: bool(s.showHiddenRepos, defaultUi.showHiddenRepos),
    home: sanitizeHome(s.home),
    manualOrder: stringLists(s.manualOrder),
    pinned: strings(s.pinned),
    foldedGroups: strings(s.foldedGroups),
    appearance: sanitizeAppearance(s.appearance),
    paletteRecent: strings(s.paletteRecent).slice(0, 12),
    homeSeenMs: typeof s.homeSeenMs === "number" && Number.isFinite(s.homeSeenMs) && s.homeSeenMs > 0 ? s.homeSeenMs : null,
    startWith: oneOf(START_WITH, s.startWith, defaultUi.startWith),
    sidebar: sanitizeSidebar(s.sidebar),
  };
}
