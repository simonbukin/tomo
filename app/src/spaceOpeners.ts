import { rpcParsed } from "./api";
import { openWorktree } from "./actions";
import { openPalette } from "./paletteSources";
import { worktreeSchema } from "./schemas";
import { machineOf } from "./spaces";
import { failToast, getState, setState, setUi, type StartAt, type State } from "./store";
import type { Worktree } from "./types";

/** The machine the window looks at: the one of the open space, else this Mac. */
export const lookedAtMachine = (s: Pick<State, "ui">): string | null => (s.ui.view === "worktree" && s.ui.activeWorktreeId ? machineOf(s.ui.activeWorktreeId) : null);

function createSpace(machine: string | null): Promise<Worktree> {
  const params = { name: null, folder: null };
  return machine ? rpcParsed("on_machine", worktreeSchema, { machine, call: { method: "space_create", params } }) : rpcParsed("space_create", worktreeSchema, params);
}

/**
 * ⌘N: a space with one terminal in the home folder of `machine` (default: the machine the window looks at), at once.
 * It has no name of its own, so it takes the name of the folder its terminal is in until it is renamed.
 */
export async function newSpace(machine: string | null = lookedAtMachine(getState())): Promise<void> {
  try {
    const w = await createSpace(machine);
    await openWorktree(w.id);
  } catch (e) {
    failToast(machine ? `No new space on ${machine}` : "No new space")(e);
  }
}

/**
 * ⌘N and the New menu: the Start in screen, which asks where the new space starts and what runs there. `repoId` opens
 * it at a new branch in that repo; Esc there makes a plain space on `machine`.
 */
export function openStartIn(at: StartAt = {}): void {
  setState({ startAt: { machine: lookedAtMachine(getState()), ...at } });
  setUi({ view: "start" });
}

/** Opens the list of closed spaces of a machine, to open one again. */
export const openReopenSpaces = (machine: string | null = null): void => openPalette({ closedOn: machine });

/** Opens the agent sessions of a machine that Tomo does not run, to resume one in a space. */
export const openImportSessions = (machine: string | null = null): void => setState({ dialog: { kind: "import-session", machine } });
