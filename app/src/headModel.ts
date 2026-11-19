import { builtins } from "./addons";
import { openExternalFor } from "./actions";
import type { MenuItem } from "./components/ui";
import { overflowMenu } from "./menus";
import { machineOf } from "./spaces";
import { getState, type State } from "./store";
import type { Machine, Worktree } from "./types";

/** Below this width the head folds the action buttons into the overflow menu, so the tabs keep the room. */
export const FOLD_BELOW_PX = 760;

/** The action buttons fold into the overflow menu when the sidebar is hidden or the head is narrow. */
export const foldsActions = (sidebarOpen: boolean, width: number | null): boolean => !sidebarOpen || (width !== null && width < FOLD_BELOW_PX);

export const branchOf = (w: Worktree): string => (w.detached ? `detached ${w.head.slice(0, 7)}` : (w.branch ?? ""));

export const capitalized = (word: string): string => word.charAt(0).toUpperCase() + word.slice(1);

const MACHINE_STATE: Record<Machine["state"], string> = { connecting: "connecting", connected: "connected", needs_login: "needs login", needs_update: "needs an update", unreachable: "unreachable" };

/** `jimbo, connected, 11 ms`: the machine chip's tooltip. */
export function machineTip(name: string, m: Pick<Machine, "state" | "rtt_ms"> | undefined): string {
  if (!m) return name;
  return [name, MACHINE_STATE[m.state], m.state === "connected" && m.rtt_ms != null ? `${m.rtt_ms} ms` : null].filter(Boolean).join(", ");
}

/** The overflow menu of a folded head: the buttons that no longer show, then the usual overflow items. */
export function foldedMenu(w: Worktree, editor: string, s: State = getState()): MenuItem[] {
  const local = !machineOf(w.id);
  const outside: MenuItem[] = [
    { label: `Open in ${editor} ↗`, run: () => openExternalFor(w.id, "editor") },
    ...(local ? [{ label: "Reveal in Finder ↗", run: () => openExternalFor(w.id, "finder") }] : []),
  ];
  const addons = builtins.flatMap((a) => a.topbar?.folded?.(w, s) ?? []);
  return [...addons, ...(addons.length ? [{ separator: true } as const] : []), ...outside, { separator: true }, ...overflowMenu(w, s)];
}
