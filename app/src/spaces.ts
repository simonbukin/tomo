import type { Worktree } from "./types";

/** The sidebar group of loose spaces. */
export const LOOSE_GROUP = "spaces";

/** A space is open while it has tabs. The one on screen counts too, so it does not vanish while its first tab starts. */
export const isOpenSpace = (w: Worktree, activeId: string | null): boolean => !w.archived_at_ms && (w.tab_count > 0 || w.id === activeId);

/** Spaces to open again: closed ones, the most recently used first. */
export const closedSpaces = (list: readonly Worktree[]): Worktree[] =>
  list.filter((w) => !w.archived_at_ms && w.tab_count === 0 && w.exists).sort((a, b) => (b.last_active_ms ?? 0) - (a.last_active_ms ?? 0));
