export type HomeEmpty = "no-repos" | "no-worktrees" | "no-matches" | null;

/** The empty state of Home. A person with loose spaces and no repository has work to show, so "no-repos" needs both. */
export function homeEmpty(repoCount: number, activeCount: number, visibleCount: number): HomeEmpty {
  if (repoCount === 0 && activeCount === 0) return "no-repos";
  if (activeCount === 0 && visibleCount === 0) return "no-worktrees";
  if (visibleCount === 0) return "no-matches";
  return null;
}

export const MACHINES_EMPTY = { title: "no machines yet", detail: "Add one below. Its spaces show in the sidebar under its name." };
export const INSIGHTS_EMPTY = { title: "nothing used yet", detail: "Use Tomo for a while, then look again." };
