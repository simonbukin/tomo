import { parseTags } from "./actions";
import { machineOf } from "./spaces";
import type { Branch, MetadataPatch, Repo, Worktree } from "./types";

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

/** What Create does with the branch box: make a new branch, track a remote one, or check out a local one. */
export interface BranchPlan {
  chip: string;
  newBranch: boolean;
  /** The ref a new branch starts from, when it is not the one in the "from" box. */
  tracks: string | null;
}

/** The plan for the text in the branch box. An empty box is a new branch with the name the daemon picks. */
export function branchPlan(name: string, branches: readonly Branch[]): BranchPlan {
  const b = branches.find((x) => x.name === name.trim());
  if (!b) return { chip: "new", newBranch: true, tracks: null };
  if (b.remote) return { chip: `tracks ${b.remote}`, newBranch: true, tracks: `${b.remote}/${b.name}` };
  const upstream = b.upstream?.split("/")[0];
  return { chip: upstream ? `tracks ${upstream}` : "local", newBranch: false, tracks: null };
}

export type RepoSource = "folder" | "url";

const REPO_URL = /^(https?:\/\/|ssh:\/\/|git@)[^\s]+$/;

/** True when the text can be what Add sends: a full or home path, or a git URL with a name at its end. */
export const repoInputValid = (source: RepoSource, text: string): boolean =>
  source === "folder" ? /^[/~]/.test(text.trim()) : REPO_URL.test(text.trim()) && repoNameOf(text) !== "";

/** `notes` for `git@github.com:acme/notes.git`. */
export const repoNameOf = (url: string): string => url.trim().replace(/\/+$/, "").replace(/\.git$/, "").split(/[/:]/).pop() ?? "";

/** Where a clone goes: next to the repositories Tomo has on this Mac, else in ~/code. */
export function cloneDest(url: string, repos: readonly Repo[]): string {
  const parents = repos.filter((r) => machineOf(r.id) === null).map((r) => r.path.replace(/\/[^/]+\/?$/, ""));
  const counts = parents.reduce<Record<string, number>>((n, p) => ({ ...n, [p]: (n[p] ?? 0) + 1 }), {});
  const parent = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] ?? "~/code";
  return `${parent}/${repoNameOf(url)}`;
}

/** What went wrong and what to do, from the error git gave the daemon. */
export function repoError(source: RepoSource, message: string): string {
  const m = message.toLowerCase();
  if (m.includes("not a git repository")) return "Not a git repository. Pick the folder that holds .git.";
  if (m.includes("no such file") || m.includes("cannot change to") || m.includes("does not exist")) return "No folder at this path. Check it, or pick the folder with the folder button.";
  if (m.includes("already exists and is not an empty directory")) return "A folder with this name is already there. Add that folder, or clone under a new name.";
  if (m.includes("could not resolve host") || m.includes("repository not found") || m.includes("could not read from remote")) return "Git could not reach this URL. Check the address and that you can sign in to it.";
  return source === "folder" ? `${message}. Pick a folder that holds a git repository.` : `${message}. Check the URL.`;
}

/** What Archive removes and what stays, with the one fact that can change your mind. Backticks mark the branch. */
export function archiveBody(w: Pick<Worktree, "branch" | "git">): string {
  const ahead = w.git?.ahead ?? 0;
  const unpushed = ahead > 0 ? `, with ${ahead} ${ahead === 1 ? "commit" : "commits"} not pushed` : "";
  const branch = w.branch ? `The branch \`${w.branch}\` stays${unpushed}.` : "The commits stay.";
  const dirty = w.git?.dirty ? " Uncommitted changes go into a checkpoint commit first." : "";
  return `The worktree folder is removed. ${branch}${dirty}`;
}
