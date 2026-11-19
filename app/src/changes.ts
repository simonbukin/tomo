import { z } from "zod";
import { rpcParsed } from "./api";
import type { ChangedFile } from "./generated";
import { changedFileSchema } from "./schemas";
import { failQuietly, setState, type State } from "./store";
import type { Id } from "./types";

declare module "./store" {
  interface State {
    /** The last `git_changes` answer for each worktree that the right panel showed. */
    changes?: Record<Id, ChangedFile[]>;
    /** The files that the person opened during each review, by the id of its checkpoint. */
    reviewSeen?: Record<Id, string[]>;
  }
}

const NONE: ChangedFile[] = [];
const UNSEEN: string[] = [];

export const changesOf = (s: State, worktreeId: Id): ChangedFile[] | null => s.changes?.[worktreeId] ?? null;

export const changesOrNone = (s: State, worktreeId: Id): ChangedFile[] => s.changes?.[worktreeId] ?? NONE;

export const seenOf = (s: State, reviewId: Id): string[] => s.reviewSeen?.[reviewId] ?? UNSEEN;

export function loadChanges(worktreeId: Id): Promise<void> {
  return rpcParsed("git_changes", z.array(changedFileSchema), { worktree_id: worktreeId })
    .then((files) => setState((s) => ({ changes: { ...s.changes, [worktreeId]: files } })))
    .catch(failQuietly("git_changes"));
}

export function markSeen(reviewId: Id, path: string): void {
  setState((s) => {
    const seen = seenOf(s, reviewId);
    return seen.includes(path) ? {} : { reviewSeen: { ...s.reviewSeen, [reviewId]: [...seen, path] } };
  });
}

/** What the agent gets when the person sends a note: the note, then Return, as if they typed it in its tab. */
export const noteInput = (note: string): string => `${note.trim()}\r`;
