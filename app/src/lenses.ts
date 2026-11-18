import { looseGroup, machineOf } from "./spaces";
import { byManualOrder, mainFirst } from "./order";
import { agentsOf, needsAttention, sortWorktrees, type QueryContext } from "./homeQuery";
import type { Id, Repo, SidebarLens, SidebarSort, Worktree, WorktreePrefill } from "./types";

export const LENSES: readonly SidebarLens[] = ["repo", "tag", "focus"];

export const LENS_LABEL: Record<SidebarLens, string> = {
  repo: "spaces",
  tag: "tags",
  focus: "focus",
};

export interface LensGroup {
  /** Unique within a lens. The collapse key, and the React key. */
  key: string;
  label: string;
  items: Worktree[];
  /** Set only in the repository lens, where a group is a real repository. */
  repo: Repo | null;
  /** What a new worktree made from this group starts with. */
  prefill: WorktreePrefill;
  machine?: string;
}

export interface LensOptions {
  repos: Repo[];
  sort: SidebarSort;
  manualOrder: Record<string, Id[]>;
  repoOrder: Id[];
  /** Pinned worktree ids, in the order that the user pinned them. */
  pinned: Id[];
  /** The names of the other machines, in sidebar order. */
  machines?: string[];
}

export const PINNED_GROUP = "pinned";

const NO_TAG = "no tag";

export const FOCUS_SECTIONS = ["needs attention", "active", "recent", "archived"] as const;

const OTHER_REPO: Repo = { id: "", path: "", name: "other", exists: true, remote_url: null };

function focusSection(w: Worktree, ctx: QueryContext): string {
  if (w.archived_at_ms) return "archived";
  if (needsAttention(w, ctx)) return "needs attention";
  if (agentsOf(ctx.agents, w.id).length > 0) return "active";
  return "recent";
}

function byRepo(list: Worktree[], ctx: QueryContext, o: LensOptions): LensGroup[] {
  return [null, ...(o.machines ?? [])].flatMap((machine) => {
    const own = <T extends { id: Id }>(xs: T[]) => xs.filter((x) => machineOf(x.id) === machine);
    const groups = repoGroups(own(list), ctx, { ...o, repos: own(o.repos) }, machine);
    return machine ? groups.map((g) => ({ ...g, machine })) : groups;
  });
}

function repoGroups(list: Worktree[], ctx: QueryContext, o: LensOptions, machine: string | null): LensGroup[] {
  const loose = looseGroup(machine);
  const ordered = o.sort === "manual" ? byManualOrder(o.repos, o.repoOrder, (r) => r.id) : o.repos;
  const groups = ordered
    .map((repo) => ({
      key: repo.id,
      label: repo.name,
      repo,
      prefill: { repoId: repo.id },
      items: sortWorktrees(list.filter((w) => w.repo_id === repo.id), o.sort, ctx, o.manualOrder[repo.id] ?? [], o.pinned),
    }))
    .filter((g) => g.items.length > 0 || !g.repo.exists);
  const orphans = sortWorktrees(list.filter((w) => w.kind !== "loose" && !o.repos.some((r) => r.id === w.repo_id)), o.sort, ctx, [], o.pinned);
  const loosed = sortWorktrees(list.filter((w) => w.kind === "loose"), o.sort, ctx, o.manualOrder[loose] ?? [], o.pinned);
  return [
    ...groups,
    ...(orphans.length > 0 ? [{ key: machine ? `@${machine}` : "", label: OTHER_REPO.name, repo: OTHER_REPO, prefill: {}, items: orphans }] : []),
    ...(loosed.length > 0 ? [{ key: loose, label: "loose", repo: null, prefill: {}, items: loosed }] : []),
  ];
}

function bucket(list: Worktree[], keyOf: (w: Worktree) => string[]): Map<string, Worktree[]> {
  const map = new Map<string, Worktree[]>();
  for (const w of list) for (const key of keyOf(w)) map.set(key, [...(map.get(key) ?? []), w]);
  return map;
}

/** A new worktree for a tag starts in the repository of the tag's worktrees, when they share one. */
export function tagPrefill(tag: string, worktrees: readonly Worktree[]): WorktreePrefill {
  const repos = new Set(worktrees.map((w) => w.repo_id));
  return repos.size === 1 ? { repoId: [...repos][0], tags: [tag] } : { tags: [tag] };
}

function labelled(
  map: Map<string, Worktree[]>,
  lens: SidebarLens,
  ctx: QueryContext,
  o: LensOptions,
  label: (key: string) => string,
  rank: (key: string, items: Worktree[]) => number,
  prefill: (key: string, items: Worktree[]) => WorktreePrefill = () => ({}),
): LensGroup[] {
  return [...map.entries()]
    .sort(([ka, ia], [kb, ib]) => rank(ka, ia) - rank(kb, ib) || ka.localeCompare(kb))
    .map(([key, items]) => ({ key: `${lens}:${key}`, label: label(key), repo: null, prefill: prefill(key, items), items: sortWorktrees(items, o.sort, ctx, [], o.pinned) }));
}

/**
 * Arrange the same worktrees a different way, below a group of the pinned worktrees. A lens filters and groups only;
 * it never reads or writes worktree state, and it adds no object of its own.
 */
export function lensGroups(list: Worktree[], lens: SidebarLens, ctx: QueryContext, o: LensOptions): LensGroup[] {
  return [...pinnedGroup(list, ctx, o), ...lensed(list, lens, ctx, o)];
}

function pinnedGroup(list: Worktree[], ctx: QueryContext, o: LensOptions): LensGroup[] {
  const items = list.filter((w) => o.pinned.includes(w.id));
  if (items.length === 0) return [];
  const sorted = o.sort === "manual" ? mainFirst(byManualOrder(items, o.pinned, (w) => w.id)) : sortWorktrees(items, o.sort, ctx);
  return [{ key: PINNED_GROUP, label: "pinned", repo: null, prefill: {}, items: sorted }];
}

function lensed(list: Worktree[], lens: SidebarLens, ctx: QueryContext, o: LensOptions): LensGroup[] {
  switch (lens) {
    case "repo":
      return byRepo(list, ctx, o);
    case "tag":
      return labelled(bucket(list, (w) => (w.metadata.tags.length > 0 ? w.metadata.tags : [NO_TAG])), lens, ctx, o, (k) => (k === NO_TAG ? k : `#${k}`), (k, items) => (k === NO_TAG ? Number.MAX_SAFE_INTEGER : -items.length), (k, items) => (k === NO_TAG ? {} : tagPrefill(k, items)));
    case "focus":
      return labelled(bucket(list, (w) => [focusSection(w, ctx)]), lens, ctx, o, (k) => k, (k) => FOCUS_SECTIONS.indexOf(k as (typeof FOCUS_SECTIONS)[number]));
  }
}
