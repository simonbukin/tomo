import { parseTags } from "./actions";
import type { MetadataPatch, Repo, Worktree } from "./types";

export function createMetadata(tags: string): MetadataPatch | undefined {
  const tagList = parseTags(tags);
  return tagList.length > 0 ? { tags: tagList } : undefined;
}

/** The repository a new worktree starts in without a prefill: the open worktree's, else the one with the most live worktrees. */
export function defaultRepoId(repos: readonly Repo[], worktrees: readonly Worktree[], activeWorktreeId: string | null): string {
  const active = worktrees.find((w) => w.id === activeWorktreeId)?.repo_id;
  if (active && repos.some((r) => r.id === active)) return active;
  const live = (id: string) => worktrees.filter((w) => w.repo_id === id && !w.archived_at_ms).length;
  return [...repos].sort((a, b) => live(b.id) - live(a.id))[0]?.id ?? "";
}
