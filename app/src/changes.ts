import { z } from "zod";
import { rpcParsed } from "./api";
import type { ChangedFile } from "./generated";
import { changedFileSchema } from "./schemas";
import { changesFailure, type ChangesFailure } from "./changesModel";
import { errorText, failQuietly, setState, type State } from "./store";
import type { Id, Worktree } from "./types";

declare module "./store" {
  interface State {
    /** The last `git_changes` answer for each worktree that the right panel showed. */
    changes?: Record<Id, ChangedFile[]>;
    /** Why the last `git_changes` of a worktree failed, until one succeeds. */
    changesFailed?: Record<Id, ChangesFailure>;
    /** The files that the person opened during each review, by the id of its checkpoint. */
    reviewSeen?: Record<Id, string[]>;
  }
}

const NONE: ChangedFile[] = [];
const UNSEEN: string[] = [];

export const changesOf = (s: State, worktreeId: Id): ChangedFile[] | null => s.changes?.[worktreeId] ?? null;

export const changesOrNone = (s: State, worktreeId: Id): ChangedFile[] => s.changes?.[worktreeId] ?? NONE;

export const seenOf = (s: State, reviewId: Id): string[] => s.reviewSeen?.[reviewId] ?? UNSEEN;

export const changesFailedOf = (s: State, worktreeId: Id): ChangesFailure | null => s.changesFailed?.[worktreeId] ?? null;

/** The changes and failures of spaces that still exist, so a removed space leaves nothing behind. */
export const keepChangesOf = (s: Pick<State, "changes" | "changesFailed">, worktrees: readonly Worktree[]): Pick<State, "changes" | "changesFailed"> => {
  const ids = new Set(worktrees.map((w) => w.id));
  const keep = <T>(record: Record<Id, T> | undefined) => Object.fromEntries(Object.entries(record ?? {}).filter(([id]) => ids.has(id)));
  return { changes: keep(s.changes), changesFailed: keep(s.changesFailed) };
};

const without = <T>(record: Record<Id, T> | undefined, id: Id): Record<Id, T> => Object.fromEntries(Object.entries(record ?? {}).filter(([key]) => key !== id));

export function loadChanges(worktreeId: Id): Promise<void> {
  return rpcParsed("git_changes", z.array(changedFileSchema), { worktree_id: worktreeId })
    .then((files) => setState((s) => ({ changes: { ...s.changes, [worktreeId]: files }, changesFailed: without(s.changesFailed, worktreeId) })))
    .catch((e) => {
      setState((s) => ({ changesFailed: { ...s.changesFailed, [worktreeId]: changesFailure(errorText(e)) } }));
      failQuietly("git_changes")(e);
    });
}

export function markSeen(reviewId: Id, path: string): void {
  setState((s) => {
    const seen = seenOf(s, reviewId);
    return seen.includes(path) ? {} : { reviewSeen: { ...s.reviewSeen, [reviewId]: [...seen, path] } };
  });
}

/** What the agent gets when the person sends a note: the note, then Return, as if they typed it in its tab. */
export const noteInput = (note: string): string => `${note.trim()}\r`;
