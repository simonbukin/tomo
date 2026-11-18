import { appLines } from "./addons";
import type { RowInput } from "./rowModel";
import { agentsOf, useStore } from "./store";
import type { Worktree } from "./types";

/** Everything a row reads from the store. Each part keeps the identity of its items, so a quiet store change draws nothing. */
export function useRowInput(w: Worktree): RowInput {
  const agents = useStore((s) => agentsOf(s, w.id));
  const attention = useStore((s) => s.attention.filter((a) => a.worktree_id === w.id));
  const exits = useStore((s) => agents.map((a) => s.panes[a.pane_id]?.exit_code ?? null));
  const rowError = useStore((s) => s.rowErrors[w.id] ?? null);
  const apps = useStore((s) => appLines(s, w.id));
  const exitCodes = Object.fromEntries(agents.map((a, i) => [a.pane_id, exits[i] ?? null]));
  return { worktree: w, agents, attention, exitCodes, rowError, apps };
}
