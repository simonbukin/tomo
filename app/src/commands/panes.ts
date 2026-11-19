import { z } from "zod";
import { copyText, focusPane, type Action } from "../actions";
import { rpc, rpcParsed } from "../api";
import { openFile } from "../editor/editor";
import { reorderTabs } from "../layoutModel";
import { agentSessionSchema, paneResultSchema, spawnResultSchema } from "../schemas";
import { failToast, getState, setState, toast } from "../store";
import { getTerminal } from "../terminals";
import type { AgentKind, Id, Pane, Tab } from "../types";

const fail = failToast("Could not move the tab");

/** Reorders at once, then the daemon's `tabs_changed` snapshot wins. A failed call puts the old order back. */
export function moveTab(tabId: Id, position: number): void {
  const tab = Object.values(getState().tabs).flat().find((t) => t.id === tabId);
  if (!tab) return;
  const before = getState().tabs[tab.worktree_id] ?? [];
  const next = reorderTabs(before, tabId, position);
  if (next.every((t, i) => t.id === before[i]?.id)) return;
  const put = (from: Tab[], to: Tab[]) => setState((s) => (s.tabs[tab.worktree_id] === from ? { tabs: { ...s.tabs, [tab.worktree_id]: to } } : {}));
  put(before, next);
  rpc("tab_move", { tab_id: tabId, position }).catch((e) => {
    put(next, before);
    fail(e);
  });
}

export function pinTab(tabId: Id, pinned: boolean): void {
  rpc("tab_pin", { tab_id: tabId, pinned }).catch(failToast(pinned ? "Could not pin the tab" : "Could not unpin the tab"));
}

/** Ends the idle agent of the pane now and keeps its session. The daemon refuses an agent at work. */
export function sleepPane(paneId: Id): void {
  rpc("pane_sleep", { pane_id: paneId }).catch(failToast("Could not put the agent to sleep"));
}

/** The restored or resumed note of a pane was read: its bar and the tab's blue dot go. */
export function dismissOrigin(paneId: Id): void {
  setState((s) => (s.originSeen[paneId] ? {} : { originSeen: { ...s.originSeen, [paneId]: true } }));
}

const markReplacing = (paneId: Id, on: boolean) =>
  setState((s) => ({ replacing: on ? { ...s.replacing, [paneId]: true } : Object.fromEntries(Object.entries(s.replacing).filter(([id]) => id !== paneId)) }));

/**
 * A tab holds one pane, so a new start takes the place of the old pane: the new one opens in the same tab, then the
 * old one closes. A second start while the first is on its way is ignored, so a double click starts one process.
 */
async function replacePane(old: Pane, start: () => Promise<Id>, failure: string): Promise<void> {
  if (getState().replacing[old.id]) return;
  markReplacing(old.id, true);
  try {
    const id = await start();
    await rpc("pane_close", { pane_id: old.id, force: true });
    window.setTimeout(() => void focusPane(id), 50);
  } catch (e) {
    failToast(failure)(e);
  } finally {
    markReplacing(old.id, false);
  }
}

/**
 * Starts the agent of the pane again in the same tab and folder: in its old session when `session` is set, else in a
 * new one.
 */
export function restartAgent(paneId: Id, kind: AgentKind, session: string | null): void {
  const pane = getState().panes[paneId];
  if (!pane) return;
  const start = () =>
    rpcParsed("agent_spawn", spawnResultSchema, { kind, worktree_id: pane.worktree_id, cwd: pane.cwd, tab_id: pane.tab_id, split_from: null, resume: session, new_tab: false, extra_args: [] }).then((r) => r.pane.id);
  void replacePane(pane, start, session ? `Could not resume ${kind}` : `Could not start ${kind}`);
}

/** A new shell in the folder of the pane whose process ended, in the same tab. */
export function restartShell(paneId: Id): void {
  const pane = getState().panes[paneId];
  if (!pane) return;
  const start = () => rpcParsed("pane_create", paneResultSchema, { worktree_id: pane.worktree_id, tab_id: pane.tab_id, cwd: pane.cwd, command: null, title: null }).then((r) => r.pane.id);
  void replacePane(pane, start, "Could not start a new shell");
}

const LOG_LINES = 400;

/** The last lines of the pane's output, as text. */
export function paneLog(paneId: Id, lines = LOG_LINES): string {
  const buffer = getTerminal(paneId)?.term?.buffer.active;
  if (!buffer) return "";
  const from = Math.max(0, buffer.length - lines);
  return Array.from({ length: buffer.length - from }, (_, i) => buffer.getLine(from + i)?.translateToString(true) ?? "")
    .join("\n")
    .trimEnd();
}

export function copyLog(paneId: Id): void {
  copyText(paneLog(paneId), "Log");
}

/** Opens the agent's own session file, which holds the history older than the snapshot. */
export async function openTranscript(paneId: Id): Promise<void> {
  const s = getState();
  const pane = s.panes[paneId];
  const session = s.agents[paneId]?.session_ref ?? pane?.agent?.session_ref;
  if (!pane || !session) return;
  try {
    const sessions = await rpcParsed("session_list", z.array(agentSessionSchema), { worktree_id: pane.worktree_id, limit: 50 });
    const found = sessions.find((x) => x.id === session || x.path === session);
    if (found) await openFile(pane.worktree_id, found.path);
    else toast({ level: "warning", title: "Could not find the transcript", detail: "The agent saved no session file for this pane." });
  } catch (e) {
    failToast("Could not open the transcript")(e);
  }
}

export const commands: Action[] = [];
