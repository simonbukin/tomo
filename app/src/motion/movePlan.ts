/**
 * Which move a change of the pane gets. Only four changes move: another tab, another space, a closed tab and a closed
 * space. The sidebar and the tab strip change at once; only the pane moves. Anything else cuts straight over.
 */
export interface Scene {
  readonly view: string;
  readonly worktreeId: string | null;
  readonly tabId: string | null;
  readonly tabIds: readonly string[];
}

export type MoveKind = "switchTab" | "switchSpace" | "closeTab" | "closeSpace";

export interface Move {
  readonly kind: MoveKind;
  /** The tab or the space the move comes from: a drain flies into its spot. */
  readonly fromId: string;
  /** The tab or the space the move goes to. */
  readonly toId: string | null;
}

/** `closing` is the space that the person asked to close, if any: its pane leaves as the view goes elsewhere. */
export function moveFor(prev: Scene | null, next: Scene, closing: string | null): Move | null {
  if (!prev?.tabId || !prev.worktreeId) return null;
  if (closing === prev.worktreeId && next.worktreeId !== prev.worktreeId) return { kind: "closeSpace", fromId: prev.worktreeId, toId: next.worktreeId };
  if (!next.worktreeId) return null;
  if (prev.worktreeId !== next.worktreeId) return { kind: "switchSpace", fromId: prev.worktreeId, toId: next.worktreeId };
  if (prev.tabId === next.tabId) return null;
  if (!next.tabIds.includes(prev.tabId)) return { kind: "closeTab", fromId: prev.tabId, toId: next.tabId };
  return next.tabId ? { kind: "switchTab", fromId: prev.tabId, toId: next.tabId } : null;
}

export const MOVE_MS: Readonly<Record<MoveKind, number>> = { switchTab: 620, switchSpace: 700, closeTab: 660, closeSpace: 720 };
