import { homePath } from "./rowModel";
import { machineOf } from "./spaces";
import { START_WITH, type Branch, type Id, type Repo, type StartWith, type Worktree } from "./types";

/** The list of places, or the branch name of a new worktree in one repo. */
export type StartMode = { kind: "list" } | { kind: "branch"; repoId: Id };

export type StartRow =
  | { kind: "place"; key: string; label: string; sub: string; where: string; worktree: Worktree }
  | { kind: "branch-in"; key: string; label: string; sub: string; repoId: Id }
  | { kind: "create"; key: string; label: string; sub: string; repoId: Id; branch: string }
  | { kind: "existing"; key: string; label: string; sub: string; repoId: Id; branch: string }
  | { kind: "terminal"; key: string; label: string; sub: string };

export interface StartGroup {
  label: string;
  rows: StartRow[];
}

export interface StartInput {
  worktrees: readonly Worktree[];
  repos: readonly Repo[];
  query: string;
  mode: StartMode;
  /** The branches of the repo in branch mode; empty in list mode. */
  branches: readonly Branch[];
  /** The prefix a new branch gets when its name has no slash, such as `you/`. */
  prefix: string;
}

const RECENT_SHOWN = 8;
const NEW_IN_SHOWN = 3;

const matches = (q: string, ...texts: (string | null | undefined)[]) => !q || texts.some((t) => (t ?? "").toLowerCase().includes(q));

/** The full branch a typed name stands for: as typed when it has a slash, else with the prefix. */
export const branchName = (typed: string, prefix: string): string => (typed.includes("/") ? typed : `${prefix}${typed}`);

const repoName = (repos: readonly Repo[], id: Id) => repos.find((r) => r.id === id)?.name ?? "";

function placeRows(s: StartInput, q: string): StartRow[] {
  const where = (w: Worktree) => [w.kind === "loose" ? "folder" : repoName(s.repos, w.repo_id), machineOf(w.id)].filter(Boolean).join(" on ");
  return s.worktrees
    .filter((w) => !w.archived_at_ms && w.exists && matches(q, w.name, w.branch, repoName(s.repos, w.repo_id), w.path))
    .sort((a, b) => (b.last_active_ms ?? 0) - (a.last_active_ms ?? 0))
    .slice(0, q ? undefined : RECENT_SHOWN)
    .map((w) => ({ kind: "place", key: `place:${w.id}`, label: w.name, sub: w.kind === "loose" ? homePath(w.path) : (w.branch ?? ""), where: where(w), worktree: w }));
}

/** Repos in the order their spaces were last used, then the rest, so the likely repo leads. */
function reposByUse(s: StartInput): Repo[] {
  const used = [...s.worktrees].sort((a, b) => (b.last_active_ms ?? 0) - (a.last_active_ms ?? 0)).map((w) => w.repo_id);
  const rank = (r: Repo) => (used.includes(r.id) ? used.indexOf(r.id) : used.length);
  return [...s.repos].filter((r) => r.exists).sort((a, b) => rank(a) - rank(b));
}

function listGroups(s: StartInput, q: string): StartGroup[] {
  const places = placeRows(s, q);
  const repos = reposByUse(s);
  const named = repos.filter((r) => matches(q, r.name));
  const branchRows: StartRow[] =
    q && places.length === 0
      ? repos.slice(0, NEW_IN_SHOWN).map((r) => ({ kind: "create", key: `create:${r.id}`, label: `New branch ${branchName(q, s.prefix)}`, sub: `in ${r.name}`, repoId: r.id, branch: branchName(q, s.prefix) }))
      : named.slice(0, q ? undefined : NEW_IN_SHOWN).map((r) => ({ kind: "branch-in", key: `branch-in:${r.id}`, label: `New branch in ${r.name}`, sub: "", repoId: r.id }));
  const terminal: StartRow[] = matches(q, "just a terminal", "plain") ? [{ kind: "terminal", key: "terminal", label: "Just a terminal", sub: "~" }] : [];
  return [
    { label: "Recent", rows: places },
    { label: "New branch", rows: branchRows },
    { label: "Other", rows: terminal },
  ].filter((g) => g.rows.length);
}

function branchGroups(s: StartInput, q: string, repoId: Id): StartGroup[] {
  const wanted = q ? branchName(q, s.prefix) : "";
  const exact = s.branches.some((b) => b.name === wanted);
  const create: StartRow[] = wanted && !exact ? [{ kind: "create", key: `create:${repoId}`, label: `Create ${wanted}`, sub: "new branch", repoId, branch: wanted }] : [];
  const existing: StartRow[] = s.branches
    .filter((b) => matches(q.toLowerCase(), b.name))
    .slice(0, RECENT_SHOWN)
    .map((b) => ({ kind: "existing", key: `existing:${b.remote ?? ""}:${b.name}`, label: b.name, sub: b.remote ? `on ${b.remote}` : "local branch", repoId, branch: b.name }));
  return [
    { label: q ? "New branch" : "Type a branch name", rows: create },
    { label: "Or open a branch you have", rows: existing },
  ].filter((g) => g.rows.length);
}

/** The groups of rows the Start in screen shows for a query, in display order. */
export function startGroups(s: StartInput): StartGroup[] {
  const q = s.query.trim().toLowerCase();
  return s.mode.kind === "branch" ? branchGroups(s, s.query.trim(), s.mode.repoId) : listGroups(s, q);
}

/** The next Start with choice, forward or back, wrapping around. */
export const cycleStartWith = (current: StartWith, back = false): StartWith => {
  const at = START_WITH.indexOf(current);
  return START_WITH[(at + (back ? START_WITH.length - 1 : 1)) % START_WITH.length];
};
