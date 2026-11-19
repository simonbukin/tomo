import type { ChangedFile, FileChange } from "./generated";
import type { AgentPresence, MachineState, Pane } from "./types";

/** The one letter of `git status` for a change, and the colour that says it. */
export const CHANGE_LETTER: Record<FileChange, { letter: string; tone: "changed" | "added" | "removed" | "quiet" }> = {
  modified: { letter: "M", tone: "changed" },
  added: { letter: "A", tone: "added" },
  deleted: { letter: "D", tone: "removed" },
  renamed: { letter: "R", tone: "changed" },
  conflicted: { letter: "U", tone: "removed" },
  untracked: { letter: "?", tone: "quiet" },
};

/** The file name and its folder, which the row shows dimmer after the name. A file at the root has no folder. */
export function splitPath(path: string): { name: string; folder: string } {
  const cut = path.lastIndexOf("/");
  return cut < 0 ? { name: path, folder: "" } : { name: path.slice(cut + 1), folder: path.slice(0, cut) };
}

export const totals = (files: readonly ChangedFile[]): { insertions: number; deletions: number } =>
  files.reduce((t, f) => ({ insertions: t.insertions + f.insertions, deletions: t.deletions + f.deletions }), { insertions: 0, deletions: 0 });

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** `4 files, 1 seen` under a review: how far the person got through the changed files. */
export function seenText(files: readonly ChangedFile[], seen: readonly string[]): string {
  const read = files.filter((f) => seen.includes(f.path)).length;
  return read > 0 ? `${count(files.length, "file")}, ${read} seen` : count(files.length, "file");
}

/** `6 files, 1 untracked` for the Git section, or `clean`. */
export function changesText(filesChanged: number, untracked: number): string {
  if (filesChanged === 0 && untracked === 0) return "clean";
  const files = filesChanged > 0 ? count(filesChanged, "file") : null;
  const loose = untracked > 0 ? `${untracked} untracked` : null;
  return [files, loose].filter(Boolean).join(", ");
}

/** The remote of an upstream such as `origin/you/branch`: the part before the first slash. */
export const remoteOf = (upstream: string): string => upstream.split("/")[0] || upstream;

export interface NoteFacts {
  readonly pane: Pick<Pane, "live" | "origin"> | null;
  readonly agent: Pick<AgentPresence, "state" | "sleep"> | null;
  readonly daemonUp: boolean;
  /** The line to the machine of the pane, or `null` on this Mac. */
  readonly machine: MachineState | "removed" | null;
}

/**
 * The agent of a review can take a note now: its pane runs it, awake, and both lines to it are up. Else the note would
 * be typed into the shell that took its place, or go nowhere.
 */
export const takesNote = ({ pane, agent, daemonUp, machine }: NoteFacts): boolean =>
  daemonUp &&
  (machine === null || machine === "connected") &&
  !!pane?.live &&
  pane.origin !== "restored" &&
  !!agent &&
  agent.state !== "exited" &&
  agent.state !== "dead" &&
  agent.sleep == null;

/** Why the changed files could not be read: the folder is outside git, or git failed this time. */
export type ChangesFailure = "not-git" | "failed";

export const changesFailure = (message: string): ChangesFailure => (message.includes("is not a git folder") ? "not-git" : "failed");

export const CHANGES_FAILURE_TEXT: Record<ChangesFailure, string> = { "not-git": "Not a git folder", failed: "Could not read the changes" };
