import { effectiveState } from "./glyphs";
import { repoName } from "./homeQuery";
import type { AgentKind, AgentPresence, AgentState, Id, Repo, Worktree } from "./types";

/** Most urgent first. An agent that wants me comes before one that is busy. */
const ORDER: Record<AgentState, number> = { waiting: 0, dead: 1, working: 2, done: 3, idle: 4, unknown: 5, exited: 6 };

export interface AgentRow {
  paneId: Id;
  worktreeId: Id;
  kind: AgentKind;
  state: AgentState;
  repo: string;
  worktree: string;
  updatedAtMs: number;
}

/**
 * Where the agents are. Presence and place only: the roster carries no task,
 * no goal, and no plan, because those belong to the agent, not to Tomo.
 * An agent that exited is gone, so it leaves the roster.
 */
export function agentRoster(agents: AgentPresence[], worktrees: Worktree[], repos: Repo[]): AgentRow[] {
  return agents
    .filter((a) => a.state !== "exited")
    .map((a) => {
      const w = worktrees.find((x) => x.id === a.worktree_id);
      return {
        paneId: a.pane_id,
        worktreeId: a.worktree_id,
        kind: a.kind,
        state: effectiveState(a),
        repo: w ? repoName(repos, w.repo_id) : "?",
        worktree: w?.name ?? "unknown",
        updatedAtMs: a.updated_at_ms,
      };
    })
    .sort((a, b) => ORDER[a.state] - ORDER[b.state] || b.updatedAtMs - a.updatedAtMs || a.worktree.localeCompare(b.worktree));
}

export function rosterSize(agents: AgentPresence[]): number {
  return agents.filter((a) => a.state !== "exited").length;
}

/** What the new tab button starts: an agent in its own tab, or a plain terminal. */
export type NewTabPick = AgentKind | "terminal";

declare module "./types" {
  interface UiState {
    /** The last thing the new tab button started. A click on the button starts it again. */
    newTabPick?: NewTabPick;
  }
}

export interface NewTabChoice {
  pick: NewTabPick;
  label: string;
  /** The key that picks it while the list is open. */
  key: string;
}

/** The new tab list: the agents first, then a plain terminal under a rule. */
export const NEW_TAB_AGENTS: readonly NewTabChoice[] = [
  { pick: "claude", label: "Claude Code", key: "1" },
  { pick: "codex", label: "Codex", key: "2" },
  { pick: "opencode", label: "OpenCode", key: "3" },
  { pick: "pi", label: "Pi", key: "4" },
];

export const NEW_TAB_TERMINAL: NewTabChoice = { pick: "terminal", label: "Terminal", key: "T" };

const NEW_TAB_CHOICES = [...NEW_TAB_AGENTS, NEW_TAB_TERMINAL];

/** The choice that a key picks while the list is open, or `null`. */
export const pickForKey = (key: string): NewTabPick | null => NEW_TAB_CHOICES.find((c) => c.key.toLowerCase() === key.toLowerCase())?.pick ?? null;

/** The saved last pick, or the terminal when none is saved or the saved one is not known. */
export const lastNewTabPick = (saved: unknown): NewTabPick => NEW_TAB_CHOICES.find((c) => c.pick === saved)?.pick ?? "terminal";
