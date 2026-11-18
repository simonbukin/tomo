import type { Pane, Tab, Worktree } from "./types";

/** The sidebar group of loose spaces. */
export const LOOSE_GROUP = "spaces";

/** A space is open while it has tabs. The one on screen counts too, so it does not vanish while its first tab starts. */
export const isOpenSpace = (w: Worktree, activeId: string | null): boolean => !w.archived_at_ms && (w.tab_count > 0 || w.id === activeId);

/** Spaces to open again: closed ones, the most recently used first. */
export const closedSpaces = (list: readonly Worktree[]): Worktree[] =>
  list.filter((w) => !w.archived_at_ms && w.tab_count === 0 && w.exists).sort((a, b) => (b.last_active_ms ?? 0) - (a.last_active_ms ?? 0));

/** A name the daemon gives a new tab: `Tab 3`. */
const DEFAULT_TAB_TITLE = /^Tab \d+$/;

/** A tab holds one terminal, so it shows the name the person gave it, or else what runs in it. */
export function tabLabel(tab: Pick<Tab, "title">, lead: Pick<Pane, "user_title" | "title" | "agent" | "cwd"> | undefined): string {
  if (!DEFAULT_TAB_TITLE.test(tab.title)) return tab.title;
  const running = lead?.user_title || (lead?.agent && lead.agent.state !== "exited" ? lead.agent.kind : null) || lead?.title;
  return running || lead?.cwd.split("/").filter(Boolean).pop() || tab.title;
}
