import { rpc } from "./api";
import type { MenuItem } from "./components/ui";
import type { InsightEvent } from "./generated";
import type { State } from "./store";
import type { UiState } from "./types";

/** Every event the app records, with the props each one may carry. The daemon adds `call.<method>` for its calls. */
export const EVENTS = {
  "view.opened": ["view"],
  "ui.changed": ["key", "value"],
  "command.ran": ["command", "via"],
  "menu.opened": ["menu"],
  "menu.chose": ["menu", "item"],
  "palette.opened": [],
  "settings.section": ["section"],
  "inspector.section": ["section", "open"],
  "theme.picked": ["theme"],
  "mod.toggled": ["mod", "on"],
} as const satisfies Record<string, readonly string[]>;

export type EventName = keyof typeof EVENTS;
export type EventProps<N extends EventName> = Partial<Record<(typeof EVENTS)[N][number], string | boolean>>;

/** How a person started something: a key, the palette, a menu, a button, or a mod. */
export type Via = "key" | "palette" | "menu" | "button" | "mod" | "other";

/** Settings that say how the person works. Ids, widths, orders, and free text are left out. */
const UI_KEYS: readonly (keyof UiState)[] = ["leftMode", "rightMode", "rightSection", "sidebarSort", "lens", "showMain", "showArchivedInSidebar", "showHiddenRepos"];
const HOME_KEYS = ["view", "sort", "group", "showArchived"] as const;

/** A short word, never a path: anything else is left out of an event. */
const word = (v: unknown): string | boolean | null => {
  if (typeof v === "boolean") return v;
  if (typeof v === "string" && v.length > 0 && v.length <= 40 && !/[/\\~]/.test(v)) return v;
  return null;
};

export function insightEvent<N extends EventName>(name: N, props: EventProps<N>, at_ms: number): InsightEvent {
  const kept = Object.entries(props).flatMap(([k, v]) => {
    const w = word(v);
    return w === null ? [] : [[k, w] as const];
  });
  return { at_ms, name, source: "app", props: Object.fromEntries(kept) };
}

export function uiEvents(prev: UiState, next: UiState, at_ms: number): InsightEvent[] {
  const view = prev.view !== next.view ? [insightEvent("view.opened", { view: next.view }, at_ms)] : [];
  const top = UI_KEYS.filter((k) => prev[k] !== next[k]).map((k) => insightEvent("ui.changed", { key: k, value: word(next[k]) ?? "other" }, at_ms));
  const home = HOME_KEYS.filter((k) => prev.home[k] !== next.home[k]).map((k) => insightEvent("ui.changed", { key: `home.${k}`, value: word(next.home[k]) ?? "other" }, at_ms));
  return [...view, ...top, ...home];
}

/** Names of the person's work: repos, worktrees, branches, paths, and tabs, in lower case. */
export function privateNames(s: Pick<State, "repos" | "worktrees" | "tabs">): string[] {
  const names = [
    ...s.repos.flatMap((r) => [r.name, r.path]),
    ...s.worktrees.flatMap((w) => [w.name, w.path, w.branch ?? ""]),
    ...Object.values(s.tabs).flatMap((tabs) => tabs.map((t) => t.title)),
  ];
  return [...new Set(names.map((n) => n.toLowerCase()).filter((n) => n.length >= 3))];
}

/** A menu item's label, or `other` when it can name the person's work: a number, a key such as `#412`, or a name. */
export function menuItemName(label: string, secrets: readonly string[]): string {
  const lower = label.toLowerCase();
  return /[#@\d]/.test(label) || secrets.some((s) => lower.includes(s)) ? "other" : label;
}

/**
 * The items of a menu that also record which one was chosen. An item in a submenu is recorded by its parent's label,
 * because a submenu often lists names of the person's work, such as tabs or worktrees.
 */
export function trackedMenu(menu: string, items: MenuItem[], secrets: readonly string[], parent?: string): MenuItem[] {
  return items.map((item) => {
    if ("separator" in item) return item;
    const label = parent ? `${parent} ▸` : menuItemName(item.label, secrets);
    const run = item.run;
    return {
      ...item,
      run: run && (() => {
        record([insightEvent("menu.chose", { menu, item: label }, Date.now())]);
        run();
      }),
      submenu: item.submenu && trackedMenu(menu, item.submenu, secrets, label),
    };
  });
}

let queue: InsightEvent[] = [];
let catalog: string[] | null = null;
let timer: number | undefined;

const FLUSH_MS = 10_000;

function flush(): void {
  window.clearTimeout(timer);
  timer = undefined;
  if (queue.length === 0 && catalog === null) return;
  const events = queue;
  const sent = catalog;
  queue = [];
  catalog = null;
  rpc("insights_track", { events, catalog: sent }).catch(() => {
    queue = [...events, ...queue].slice(-2000);
    catalog ??= sent;
    timer ??= window.setTimeout(flush, FLUSH_MS);
  });
}

export function record(events: InsightEvent[]): void {
  if (events.length === 0) return;
  queue = [...queue, ...events];
  timer ??= window.setTimeout(flush, FLUSH_MS);
}

export function track<N extends EventName>(name: N, props: EventProps<N> = {}): void {
  record([insightEvent(name, props, Date.now())]);
}

/** Everything there is to use: the app's events and `command:<id>` for each command. */
export function setCatalog(commandIds: readonly string[]): void {
  catalog = [...new Set([...Object.keys(EVENTS), ...commandIds.map((id) => `command:${id}`)])].sort();
  timer ??= window.setTimeout(flush, FLUSH_MS);
}

export function startInsights(): () => void {
  const onHide = () => document.visibilityState === "hidden" && flush();
  document.addEventListener("visibilitychange", onHide);
  window.addEventListener("beforeunload", flush);
  return () => {
    document.removeEventListener("visibilitychange", onHide);
    window.removeEventListener("beforeunload", flush);
    flush();
  };
}
