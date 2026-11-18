import { agentsOf, needsAttention, repoName, worktreeStatus, type QueryContext } from "./homeQuery";
import type { AppRow } from "./appsModel";
import { isOpenSpace, machineOf } from "./spaces";
import type { Status } from "./glyphs";
import type { HomeScope, Machine, Repo, Worktree } from "./types";

export const ALL: HomeScope = { kind: "all" };

export function sameScope(a: HomeScope, b: HomeScope): boolean {
  if (a.kind !== b.kind) return false;
  switch (a.kind) {
    case "all":
      return true;
    case "repo":
      return a.repoId === (b as { repoId: string }).repoId;
    case "tag":
      return a.tag === (b as { tag: string }).tag;
  }
}

/** The worktrees a scope covers. Every scope reads fields the worktree already has. */
export function scopeWorktrees(list: Worktree[], scope: HomeScope): Worktree[] {
  switch (scope.kind) {
    case "all":
      return list;
    case "repo":
      return list.filter((w) => w.repo_id === scope.repoId);
    case "tag":
      return list.filter((w) => w.metadata.tags.includes(scope.tag));
  }
}

export function scopeTitle(scope: HomeScope, repos: Repo[]): string {
  switch (scope.kind) {
    case "all":
      return "all work";
    case "repo":
      return repoName(repos, scope.repoId);
    case "tag":
      return `#${scope.tag}`;
  }
}

export function scopeKind(scope: HomeScope): string {
  return scope.kind === "all" ? "" : scope.kind === "repo" ? "repository" : scope.kind;
}

export interface Tally {
  worktrees: number;
  agents: number;
  apps: number;
  attention: number;
  lastActiveMs: number | null;
}

/** Apps arrive from the caller, because only an addon finds a running app. With none, the count is zero. */
export function tally(list: Worktree[], ctx: QueryContext, apps: readonly AppRow[] = []): Tally {
  const live = list.filter((w) => !w.archived_at_ms);
  const ids = new Set(live.map((w) => w.id));
  const times = live.map((w) => w.last_active_ms).filter((t): t is number => typeof t === "number");
  return {
    worktrees: live.length,
    agents: live.reduce((n, w) => n + agentsOf(ctx.agents, w.id).length, 0),
    apps: apps.filter((a) => ids.has(a.worktreeId)).length,
    attention: live.filter((w) => needsAttention(w, ctx)).length,
    lastActiveMs: times.length > 0 ? Math.max(...times) : null,
  };
}

export function statusLine(t: Tally): string {
  if (t.worktrees === 0) return "Nothing active.";
  const active = `${t.worktrees} ${t.worktrees === 1 ? "worktree" : "worktrees"} active.`;
  if (t.attention === 0) return active;
  return `${active} ${t.attention} ${t.attention === 1 ? "needs" : "need"} your attention.`;
}

/** The spaces of one machine on Home. `machine` is null for this Mac. */
export interface MachineSpaces {
  machine: Machine | null;
  open: Worktree[];
}

const URGENCY: Partial<Record<Status, number>> = { needs: 0, failed: 1, working: 2, done: 3 };

const urgency = (w: Worktree, ctx: Pick<QueryContext, "agents">): number => {
  const status = worktreeStatus(w, ctx);
  return (status && URGENCY[status]) ?? 4;
};

/**
 * The open spaces of this Mac, then of each machine in its saved order. In a machine, a space that needs you comes
 * first, then one that failed, one that works, one that finished, then the most recently used. A machine with no open
 * space still has an entry, so its state shows.
 */
export function machineSpaces(list: readonly Worktree[], machines: readonly Machine[], ctx: Pick<QueryContext, "agents">, activeId: string | null = null): MachineSpaces[] {
  const open = list.filter((w) => isOpenSpace(w, activeId));
  const sorted = (name: string | null) =>
    open.filter((w) => machineOf(w.id) === name).sort((a, b) => urgency(a, ctx) - urgency(b, ctx) || (b.last_active_ms ?? 0) - (a.last_active_ms ?? 0) || a.name.localeCompare(b.name));
  return [{ machine: null, open: sorted(null) }, ...machines.map((m) => ({ machine: m, open: sorted(m.name) }))];
}
