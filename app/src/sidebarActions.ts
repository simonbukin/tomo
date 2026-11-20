import { openStartIn } from "./spaceOpeners";
import { dialMachine, removeMachine } from "./actions";
import type { MenuItem } from "./components/ui";
import { openMenu } from "./contextMenu";
import { worktreeLead } from "./homeQuery";
import { STATE_TEXT } from "./machineText";
import { machineOf } from "./spaces";
import { queryContext, useStore, type State } from "./store";
import type { AgentPresence, Id, Machine, MachineState, Worktree } from "./types";

/** The event that starts the rename in place of a space's sidebar row. */
export const RENAME_EVENT = "tomo:rename-space";

/**
 * Asks the shown sidebar row of a space to start its rename in place. The first row that shows the space claims it.
 * False when no row shows the space now: a folded group, the rail, or the Inbox.
 */
export const renameInPlace = (id: Id): boolean => !window.dispatchEvent(new CustomEvent(RENAME_EVENT, { detail: id, cancelable: true }));

export const newSpaceOn = (name: string | null): void => openStartIn({ machine: name });

/** The colour of a machine state: green connected, blue coming back, yellow a fix waits for you, red down. */
export const MACHINE_TONE: Record<MachineState, "ok" | "back" | "busy" | "bad"> = { connected: "ok", connecting: "back", needs_login: "busy", needs_update: "busy", unreachable: "bad" };

/** The hover text of a machine head: its state, and the round trip while it is connected. */
export function machineHint(m: Machine): string {
  const rtt = m.state === "connected" && m.rtt_ms != null ? `, ${m.rtt_ms} ms` : "";
  return [`${STATE_TEXT[m.state]}${rtt}`, m.problem].filter(Boolean).join("\n");
}

/** The menu of a machine head. `extra` holds what every group head offers, such as the sort. */
export const machineMenu = (m: Machine, extra: MenuItem[]): MenuItem[] => [
  { label: "dial now", run: () => dialMachine(m.name) },
  { label: "new space here", disabled: m.state !== "connected", run: () => newSpaceOn(m.name) },
  { separator: true },
  ...extra,
  { separator: true },
  { label: "remove machine…", danger: true, run: () => removeMachine(m) },
];

export const openMachineMenu = (e: React.MouseEvent, m: Machine, extra: MenuItem[]) => openMenu(e, machineMenu(m, extra), "machine");

/** The most urgent agent of a space: the one whose glyph the row, the rail tile and the hover card show. */
export const useRowLead = (w: Worktree): AgentPresence | null => useStore((s) => worktreeLead(w, queryContext(s)));

/** When the current turn of an agent started, or null when it does not work now. */
export const useTurnStart = (agent: AgentPresence | null): number | null => useStore((s) => (agent ? (s.turnStarts[agent.pane_id] ?? null) : null));

/** True when the space lives on another machine that is not connected now. */
export const isOffline = (s: Pick<State, "machines">, w: Pick<Worktree, "id">): boolean => {
  const name = machineOf(w.id);
  return !!name && s.machines.find((m) => m.name === name)?.state !== "connected";
};

export const useOffline = (w: Worktree): boolean => useStore((s) => isOffline(s, w));
