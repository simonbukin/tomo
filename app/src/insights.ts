import { rpc } from "./api";
import type { InsightEvent } from "./generated";
import type { UiState } from "./types";

/** The surface a click landed in, by the nearest region of the shell. Order matters: a menu or the palette sits on top. */
const SURFACES: readonly (readonly [string, string])[] = [
  [".menu-popup", "menu"],
  [".palette", "palette"],
  [".settings-page", "settings"],
  [".rightbar", "right-sidebar"],
  [".sidebar", "sidebar"],
  [".rail", "rail"],
  [".bottom-strip", "bottom-strip"],
  [".wt-header", "worktree-header"],
  [".tabbar", "tabs"],
  [".home", "home"],
  [".column-head", "top-strip"],
  [".layout-root", "panes"],
];

const CONTROLS = "button, [role=button], [role=menuitem], [role=tab], [role=option], [role=switch], a[href]";

/** Settings that say how the person works. Ids, widths, orders, and free text are left out. */
const UI_KEYS: readonly (keyof UiState)[] = ["view", "leftMode", "rightMode", "rightSection", "sidebarSort", "lens", "showMain", "showArchivedInSidebar", "showHiddenRepos"];
const HOME_KEYS = ["view", "sort", "group", "showArchived"] as const;

export const UI_CATALOG: readonly string[] = [...UI_KEYS.map((k) => `ui:${k}`), ...HOME_KEYS.map((k) => `ui:home.${k}`)];

const short = (v: unknown): string | null => {
  if (typeof v === "boolean") return String(v);
  if (typeof v === "string" && v.length > 0 && v.length <= 40 && !/[/\\]/.test(v)) return v;
  return null;
};

export function uiEvents(prev: UiState, next: UiState, at_ms: number): InsightEvent[] {
  const top = UI_KEYS.filter((k) => prev[k] !== next[k]).flatMap((k) => {
    const value = short(next[k]);
    return value === null ? [] : [{ at_ms, kind: "ui", name: k, detail: value }];
  });
  const home = HOME_KEYS.filter((k) => prev.home[k] !== next.home[k]).flatMap((k) => {
    const value = short(next.home[k]);
    return value === null ? [] : [{ at_ms, kind: "ui", name: `home.${k}`, detail: value }];
  });
  return [...top, ...home];
}

/** A control's name for a click: its accessible label or title, never its text, which can be a branch or a path. */
export function clickEvent(target: Element, at_ms: number): InsightEvent | null {
  const control = target.closest(CONTROLS);
  if (!control) return null;
  const name = (control.getAttribute("data-insight") ?? control.getAttribute("aria-label") ?? control.getAttribute("title") ?? "").split(" · ")[0].trim();
  if (!name || name.length > 60) return null;
  const surface = SURFACES.find(([selector]) => control.closest(selector))?.[1] ?? "other";
  return { at_ms, kind: "click", name, detail: surface };
}

export const commandEvent = (id: string, at_ms: number): InsightEvent => ({ at_ms, kind: "command", name: id, detail: null });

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
  });
}

export function track(events: InsightEvent[]): void {
  if (events.length === 0) return;
  queue = [...queue, ...events];
  timer ??= window.setTimeout(flush, FLUSH_MS);
}

/** Everything there is to use, so that a report can name what nobody used. */
export function setCatalog(entries: string[]): void {
  catalog = [...new Set(entries)].sort();
  timer ??= window.setTimeout(flush, FLUSH_MS);
}

export function startInsights(): () => void {
  const onClick = (e: MouseEvent) => {
    const event = e.target instanceof Element ? clickEvent(e.target, Date.now()) : null;
    if (event) track([event]);
  };
  const onHide = () => document.visibilityState === "hidden" && flush();
  document.addEventListener("click", onClick, { capture: true });
  document.addEventListener("visibilitychange", onHide);
  window.addEventListener("beforeunload", flush);
  return () => {
    document.removeEventListener("click", onClick, { capture: true });
    document.removeEventListener("visibilitychange", onHide);
    window.removeEventListener("beforeunload", flush);
    flush();
  };
}
