import { dismissal, needsYouOf, needsYouPane, nextNeedsYou } from "./needsYou";
import { flatSpaces, sidebarList, type SidebarList } from "./sidebarList";
import { isOpenSpace, machineOf } from "./spaces";
import { track, type Via } from "./insights";
import { openPalette } from "./paletteSources";
import { paneResultSchema, spawnResultSchema, tabSchema, worktreeOpenedSchema, worktreeSchema } from "./schemas";
import { builtins } from "./addons";
import { moduleCommands } from "./commands";
import { stepZoom, type Appearance } from "./appearance";
import { openUrl } from "@tauri-apps/plugin-opener";
import { RpcFailure, rpc, rpcParsed } from "./api";
import { isDirty } from "./editor/sessions";
import {activeTab, agentsOf, clearSelection, errorText, failQuietly, failToast, getState, needsMe, paneIds, setRowError, setState, setUi, showStatus, splitsAllowed, queryContext, toast, type State} from "./store";
import { newSpace, openImportSessions, openReopenSpaces } from "./spaceOpeners";
import { archiveBody } from "./createWorktree";
import { focusTerminal, neighbor } from "./terminals";
import type { AgentKind, CheckpointMode, Id, Machine, SidebarSort, SplitDirection, Tab, Worktree } from "./types";

const byId = (id: Id) => getState().worktrees.find((w) => w.id === id) ?? null;

export type CommandGroup = "Navigation" | "Spaces" | "Worktrees" | "Tabs" | "Panes" | "Agents" | "Editor" | "General";

export interface Action {
  id: string;
  label: string;
  run: () => void | Promise<void>;
  whenWorktree?: boolean;
  when?: () => boolean;
  /** False when a setting turns the command off. It then leaves the palette, the keys, the menu bar, and the shortcut list. */
  offered?: () => boolean;
  /** Section in the keyboard shortcut reference and the palette. */
  group?: CommandGroup;
}

/** The row and the header show a crash for as long as it is open, so a person who opens the worktree has seen it. */
function viewCrashes(worktreeId: Id): void {
  getState()
    .attention.filter((a) => a.worktree_id === worktreeId && a.kind === "crash" && a.viewed_at_ms == null && a.resolved_at_ms == null)
    .forEach((a) => void rpc("attention_view", { id: a.id }).catch(failQuietly("attention_view")));
}

/** Opens the worktree and focuses `paneId`, or the active pane when it is absent. */
export async function openWorktree(worktreeId: Id, paneId?: Id): Promise<void> {
  setUi({ view: "worktree", activeWorktreeId: worktreeId });
  viewCrashes(worktreeId);
  try {
    const r = await rpcParsed("worktree_open", worktreeOpenedSchema, { worktree_id: worktreeId });
    const tab = r.tabs.find((t) => t.is_active) ?? r.tabs[0];
    if (paneId) window.setTimeout(() => focusPane(paneId), 50);
    else if (tab?.active_pane_id) window.setTimeout(() => focusTerminal(tab.active_pane_id!), 50);
  } catch (e) {
    failToast("Could not open worktree")(e);
  }
}

/** The element id of a Home section, so a command can scroll to it. */
export const homeSectionId = (id: string): string => `home-${id}`;

/** Shows Home with no search and no scope, then scrolls to one of its sections and focuses its first row. */
export function showHomeSection(id: string): void {
  setUi({ view: "home", home: { ...getState().ui.home, scope: { kind: "all" }, query: "", filters: [] } });
  window.requestAnimationFrame(() =>
    window.requestAnimationFrame(() => {
      const section = document.getElementById(homeSectionId(id));
      section?.scrollIntoView({ block: "start" });
      section?.querySelector<HTMLElement>("[data-nav]")?.focus({ preventScroll: true });
    }),
  );
}

/** The person stops looking at the window. `setUi` sets the mark when the person leaves Home. The next "since you left" summary starts here. Before the first snapshot, a save would write the default UI state over the saved one. */
export function markSeen(): void {
  if (getState().loaded) setUi({ homeSeenMs: Date.now() });
}

export function setPinned(worktreeId: Id, pinned: boolean): void {
  const rest = getState().ui.pinned.filter((id) => id !== worktreeId);
  setUi({ pinned: pinned ? [...rest, worktreeId] : rest });
}

/** Ends the tabs of a space after the person agrees. The space stays, and Reopen brings it back. */
export function closeSpace(w: Worktree | null): void {
  if (!w) return;
  const agents = Object.values(getState().agents).filter((a) => a.worktree_id === w.id && a.state !== "exited").length;
  const tabs = w.tab_count === 1 ? "Its tab ends" : `Its ${w.tab_count} tabs end`;
  const body = `${tabs}${agents ? `, with ${agents === 1 ? "an agent" : `${agents} agents`}` : ""}. The space stays: reopen it from Home.`;
  setState({
    dialog: {
      kind: "confirm",
      title: `Close ${w.name}?`,
      body,
      confirmLabel: "Close space",
      destructive: agents > 0,
      onConfirm: () => {
        if (getState().ui.activeWorktreeId === w.id) setUi({ view: "home" });
        rpc("space_close", { worktree_id: w.id }).catch(failToast("Could not close the space"));
      },
    },
  });
}

export function currentWorktree(): Worktree | null {
  const s = getState();
  return s.worktrees.find((w) => w.id === s.ui.activeWorktreeId) ?? null;
}

export function focusedPaneId(): Id | null {
  const s = getState();
  if (s.ui.view !== "worktree") return null;
  return activeTab(s, s.ui.activeWorktreeId)?.active_pane_id ?? null;
}

export async function focusPane(paneId: Id): Promise<void> {
  focusTerminal(paneId);
  await rpc("pane_focus", { pane_id: paneId }).catch(failQuietly("pane_focus"));
}

export async function splitPane(direction: SplitDirection): Promise<void> {
  const w = currentWorktree();
  if (!w) return;
  const pane = focusedPaneId();
  try {
    const r = pane
      ? await rpcParsed("pane_split", paneResultSchema, { pane_id: pane, direction, command: null })
      : await rpcParsed("pane_create", paneResultSchema, { worktree_id: w.id, tab_id: null, cwd: null, command: null, title: null });
    window.setTimeout(() => focusPane(r.pane.id), 50);
  } catch (e) {
    failToast("Split failed")(e);
  }
}

export async function newTab(): Promise<void> {
  const w = currentWorktree();
  if (!w) return;
  try {
    const tab = await rpcParsed("tab_create", tabSchema, { worktree_id: w.id, title: null });
    if (tab.active_pane_id) window.setTimeout(() => focusPane(tab.active_pane_id!), 50);
  } catch (e) {
    failToast("New tab failed")(e);
  }
}

/** Asks before a close drops unsaved editor buffers. Runs `close` at once when nothing is unsaved. */
function confirmUnsaved(paneIdsToClose: Id[], what: string, close: () => void): void {
  const unsaved = paneIdsToClose.filter(isDirty).map((id) => getState().panes[id]?.editor?.path ?? id);
  if (!unsaved.length) return close();
  setState({
    dialog: {
      kind: "confirm",
      title: `Close ${what} with unsaved edits?`,
      body: `${unsaved.join(", ")} ${unsaved.length === 1 ? "has" : "have"} edits that are not saved. Closing discards them.`,
      confirmLabel: "Discard and close",
      destructive: true,
      onConfirm: close,
    },
  });
}

export function closePane(paneId?: Id): void {
  const id = paneId ?? focusedPaneId();
  if (id) confirmUnsaved([id], "pane", () => void closePaneNow(id));
}

async function closePaneNow(id: Id): Promise<void> {
  try {
    await rpc("pane_close", { pane_id: id, force: false });
  } catch (e) {
    if (e instanceof RpcFailure && e.code === "conflict") {
      setState({
        dialog: {
          kind: "confirm",
          title: "Close pane?",
          body: "Processes are still running in this pane. Closing it sends a hangup to the shell and its jobs.",
          confirmLabel: "Close pane",
          destructive: true,
          onConfirm: () => rpc("pane_close", { pane_id: id, force: true }).catch(failToast("Close pane failed")),
        },
      });
    } else failToast("Close pane failed")(e);
  }
}

export function closeTab(tabId: Id): void {
  const tab = Object.values(getState().tabs).flat().find((t) => t.id === tabId);
  confirmUnsaved(tab ? paneIds(tab.layout) : [], "tab", () => void closeTabNow(tabId));
}

async function closeTabNow(tabId: Id): Promise<void> {
  try {
    await rpc("tab_close", { tab_id: tabId, force: false });
  } catch (e) {
    if (e instanceof RpcFailure && e.code === "conflict") {
      setState({
        dialog: {
          kind: "confirm",
          title: "Close tab?",
          body: "Processes are still running in this tab. Closing it sends a hangup to every shell in it.",
          confirmLabel: "Close tab",
          destructive: true,
          onConfirm: () => rpc("tab_close", { tab_id: tabId, force: true }).catch(failToast("Close tab failed")),
        },
      });
    } else failToast("Close tab failed")(e);
  }
}

export function activateTab(tabId: Id): void {
  const s = getState();
  const tab = Object.values(s.tabs).flat().find((t) => t.id === tabId);
  rpc("tab_activate", { tab_id: tabId }).catch(failQuietly("tab_activate"));
  if (tab?.active_pane_id) window.setTimeout(() => focusTerminal(tab.active_pane_id!), 30);
}

export function cycleTab(delta: number): void {
  const s = getState();
  const tabs = s.tabs[s.ui.activeWorktreeId ?? ""] ?? [];
  if (tabs.length < 2) return;
  const idx = Math.max(0, tabs.findIndex((t) => t.is_active));
  activateTab(tabs[(idx + delta + tabs.length) % tabs.length].id);
}

/** The sidebar as the store has it now: the open spaces, and the spaces that need you, in sidebar order. */
export function sidebarOf(s: State): SidebarList {
  const active = s.ui.view === "worktree" ? s.ui.activeWorktreeId : null;
  const ui = s.ui;
  return sidebarList(s.worktrees.filter((w) => isOpenSpace(w, active)), needsYouOf(s), queryContext(s), {
    sort: ui.sidebarSort,
    manualOrder: ui.manualOrder,
    pinned: ui.pinned,
    machines: s.machines.map((m) => m.name),
    hiddenRepos: ui.showHiddenRepos ? [] : ui.hiddenRepos,
  });
}

export const sidebarSpaces = (s: State): Worktree[] => flatSpaces(sidebarOf(s));

export function cycleWorktree(delta: number): void {
  const s = getState();
  const open = sidebarSpaces(s);
  if (!open.length) return;
  const idx = open.findIndex((w) => w.id === s.ui.activeWorktreeId);
  const next = open[(idx + delta + open.length) % open.length];
  openWorktree(next.id);
}

export function focusDirection(dir: "left" | "right" | "up" | "down"): void {
  const s = getState();
  const tab = activeTab(s, s.ui.activeWorktreeId);
  const from = tab?.active_pane_id;
  if (!tab || !from) return;
  const target = neighbor(from, paneIds(tab.layout), dir);
  if (target) focusPane(target);
}

/** Opens the next space that needs you, in the order of the needs-you group, and focuses the agent that waits or died there. */
export async function goToNextNeedsYou(): Promise<void> {
  const s = getState();
  const next = nextNeedsYou(needsYouOf(s), s.ui.view === "worktree" ? s.ui.activeWorktreeId : null);
  if (!next) return;
  await openWorktree(next.id);
  const pane = needsYouPane(Object.values(s.agents), (id) => Boolean(s.panes[id]), next.id);
  if (pane) await focusPane(pane);
}

/**
 * Takes spaces out of the needs-you list: resolves their checkpoints, marks their crashes as viewed and their dead
 * agents as seen. It stops no process, and an agent that waits now stays in the list.
 */
export function dismissNeeds(worktreeIds: readonly Id[]): void {
  const s = getState();
  const d = dismissal(worktreeIds, { agents: Object.values(s.agents), attention: s.attention });
  d.resolve.forEach(resolveCheckpoint);
  d.view.forEach((id) => void rpc("attention_view", { id }).catch(failQuietly("attention_view")));
  d.seen.forEach((pane_id) => void rpc("agent_seen", { pane_id }).catch(failQuietly("agent_seen")));
}

export async function nextAttention(): Promise<void> {
  const s = getState();
  const item = needsMe(s)[0];
  if (!item) return;
  if (item.pane_id && s.panes[item.pane_id]) {
    await openWorktree(item.worktree_id);
    await focusPane(item.pane_id);
  } else {
    await openWorktree(item.worktree_id);
  }
  await rpc("attention_view", { id: item.id }).catch(failQuietly("attention_view"));
}

export interface SpawnOptions {
  /** Resume this agent session id instead of a fresh one. */
  resume?: string;
  /** Open the agent in its own tab instead of a split of the focused pane. */
  newTab?: boolean;
}

export async function spawnAgent(kind: AgentKind, worktreeId?: Id, opts: SpawnOptions = {}): Promise<void> {
  const w = worktreeId ? byId(worktreeId) : currentWorktree();
  if (!w) {
    toast({ level: "info", title: "Open a worktree first" });
    return;
  }
  const from = !opts.newTab && splitsAllowed(getState()) && w.id === currentWorktree()?.id ? focusedPaneId() : null;
  try {
    const r = await rpcParsed("agent_spawn", spawnResultSchema, { kind, worktree_id: w.id, cwd: null, tab_id: null, split_from: from, resume: opts.resume ?? null, new_tab: !!opts.newTab, extra_args: [] });
    if (w.id !== getState().ui.activeWorktreeId) await openWorktree(w.id);
    window.setTimeout(() => focusPane(r.pane.id), 80);
  } catch (e) {
    failToast(`Could not start ${kind}`)(e);
  }
}

export async function newTerminalIn(worktreeId: Id): Promise<void> {
  try {
    const r = await rpcParsed("pane_create", paneResultSchema, { worktree_id: worktreeId, tab_id: null, cwd: null, command: null, title: null });
    await openWorktree(worktreeId);
    window.setTimeout(() => focusPane(r.pane.id), 80);
  } catch (e) {
    failToast("New terminal failed")(e);
  }
}

export async function newTabIn(worktreeId: Id): Promise<void> {
  try {
    const tab = await rpcParsed("tab_create", tabSchema, { worktree_id: worktreeId, title: null });
    await openWorktree(worktreeId);
    if (tab.active_pane_id) window.setTimeout(() => focusPane(tab.active_pane_id!), 80);
  } catch (e) {
    failToast("New tab failed")(e);
  }
}

export function openExternalUrl(url: string): void {
  openUrl(url).catch(failToast("Could not open link"));
}

export function closeOtherTabs(tabId: Id): void {
  const s = getState();
  const tab = Object.values(s.tabs).flat().find((t) => t.id === tabId);
  if (!tab) return;
  for (const t of s.tabs[tab.worktree_id] ?? []) if (t.id !== tabId) closeTab(t.id);
}

const ARCHIVE_BODY = "tomo commits a checkpoint of uncommitted changes to the branch, closes panes, removes build directories, and removes the worktree. The branch stays.";
const DISCARD_LABEL = "discard uncommitted changes";
const checkpointMode = (discard: boolean): CheckpointMode => (discard ? "discard" : "checkpoint");

const failOn = (worktreeId: Id, op: string) => (e: unknown) => {
  const message = (e as Error).message;
  setRowError(worktreeId, { op, message });
  toast({ level: "error", title: `${op} failed`, detail: message });
};

/** A warning for an archive that drops unsaved editor buffers, or an empty string. */
function unsavedIn(worktreeIds: Id[]): string {
  const paths = Object.values(getState().panes)
    .filter((p) => worktreeIds.includes(p.worktree_id) && isDirty(p.id))
    .map((p) => p.editor?.path ?? p.id);
  return paths.length ? ` Unsaved edits in ${paths.join(", ")} are lost.` : "";
}

export function archiveWorktree(worktreeId: Id): void {
  const w = byId(worktreeId);
  if (!w) return;
  setState({
    dialog: {
      kind: "confirm",
      title: `Archive ${w.name}?`,
      body: archiveBody(w) + unsavedIn([worktreeId]),
      confirmLabel: "Archive",
      destructive: true,
      check: DISCARD_LABEL,
      onConfirm: (discard) => {
        if (getState().ui.activeWorktreeId === worktreeId) setUi({ view: "home" });
        rpc("worktree_archive", { worktree_id: worktreeId, checkpoint: checkpointMode(discard) }).then(() => {
          setRowError(worktreeId, null);
          showStatus(`Archived ${w.name}`);
        }, failOn(worktreeId, "archive"));
      },
    },
  });
}

export function resolveCheckpoint(id: Id): void {
  rpc("checkpoint_resolve", { id })
    .then(() => setState((s) => ({ attention: s.attention.filter((a) => a.id !== id) })))
    .catch(failQuietly("checkpoint_resolve"));
}

export function restoreWorktree(worktreeId: Id): void {
  rpcParsed("worktree_restore", worktreeSchema, { worktree_id: worktreeId })
    .then((w) => {
      setRowError(worktreeId, null);
      openWorktree(w.id);
    }, failOn(worktreeId, "restore"));
}

export function parseTags(text: string): string[] {
  return [...new Set(text.split(",").map((t) => t.trim().replace(/^#/, "")).filter(Boolean))];
}

export async function bulkMetadata(ids: Id[], patch: Record<string, unknown>): Promise<void> {
  await Promise.allSettled(ids.map((id) => setMetadata(id, patch)));
}

function tabOfPane(paneId: Id): Tab | null {
  const s = getState();
  const pane = s.panes[paneId];
  return pane ? Object.values(s.tabs).flat().find((t) => t.id === pane.tab_id) ?? null : null;
}

export function toggleZoom(paneId?: Id): void {
  const id = paneId ?? focusedPaneId();
  const tab = id ? tabOfPane(id) : null;
  if (!id || !tab) return;
  rpc("pane_zoom", { pane_id: id, tab_id: tab.id }).catch(failToast("Zoom failed"));
}

export function equalizeTab(tabId: Id): void {
  rpc("layout_equalize", { tab_id: tabId }).catch(failToast("Layout change failed"));
}

export function rotateSplit(tabId: Id): void {
  rpc("layout_rotate", { tab_id: tabId, split_id: null }).catch(failToast("Layout change failed"));
}

export function swapPanes(a: Id, b: Id): void {
  rpc("pane_swap", { pane_a: a, pane_b: b }).catch(failToast("Layout change failed"));
}

export function bulkAddTag(ids: Id[]): void {
  setState({
    dialog: {
      kind: "prompt",
      title: `Add tag to ${ids.length} worktrees`,
      initial: "",
      placeholder: "tag",
      onSubmit: async (value) => {
        const tag = value.trim().replace(/^#/, "");
        if (!tag) return;
        for (const id of ids) {
          const w = byId(id);
          if (w && !w.metadata.tags.includes(tag)) await setMetadata(id, { tags: [...w.metadata.tags, tag] });
        }
      },
    },
  });
}

export function bulkPromptTags(ids: Id[]): void {
  setState({
    dialog: {
      kind: "prompt",
      title: `Tags for ${ids.length} worktrees (replaces)`,
      initial: "",
      onSubmit: (value) => bulkMetadata(ids, { tags: parseTags(value) }),
    },
  });
}

export function bulkArchive(ids: Id[]): void {
  const targets = ids.map(byId).filter((w): w is Worktree => !!w && !w.is_main && !w.archived_at_ms && w.exists);
  const skipped = ids.length - targets.length;
  if (!targets.length) {
    toast({ level: "info", title: "Nothing to archive in the selection" });
    return;
  }
  setState({
    dialog: {
      kind: "confirm",
      title: `Archive ${targets.length} worktrees?`,
      body: `${targets.map((w) => w.name).join(", ")}. ${ARCHIVE_BODY}${unsavedIn(targets.map((w) => w.id))}${skipped ? ` ${skipped} skipped (main or already archived).` : ""}`,
      confirmLabel: "Archive all",
      check: DISCARD_LABEL,
      onConfirm: async (discard) => {
        if (targets.some((w) => w.id === getState().ui.activeWorktreeId)) setUi({ view: "home" });
        const results = await Promise.allSettled(targets.map((w) => rpc("worktree_archive", { worktree_id: w.id, checkpoint: checkpointMode(discard) })));
        results.forEach((r, i) => setRowError(targets[i].id, r.status === "rejected" ? { op: "archive", message: (r.reason as Error).message } : null));
        const ok = results.filter((r) => r.status === "fulfilled").length;
        clearSelection();
        if (ok === targets.length) showStatus(`Archived ${ok}${skipped ? `, skipped ${skipped}` : ""}`);
        else toast({ level: "error", title: `Archived ${ok} of ${targets.length}`, detail: "the failed rows show the error" });
      },
    },
  });
}

export async function bulkRestore(ids: Id[]): Promise<void> {
  const targets = ids.map(byId).filter((w): w is Worktree => !!w && !!w.archived_at_ms);
  const results = await Promise.allSettled(targets.map((w) => rpc("worktree_restore", { worktree_id: w.id })));
  results.forEach((r, i) => setRowError(targets[i].id, r.status === "rejected" ? { op: "restore", message: errorText(r.reason) } : null));
  const failed = targets.filter((_, i) => results[i].status === "rejected");
  clearSelection();
  if (failed.length) toast({ level: "error", title: `Restore failed for ${failed.length} of ${targets.length}`, detail: failed.map((w) => w.name).join(", ") });
  else if (targets.length) showStatus(`Restored ${targets.length}`);
}

export function setRepoHidden(repoId: Id, hidden: boolean): void {
  const list = getState().ui.hiddenRepos.filter((r) => r !== repoId);
  setUi({ hiddenRepos: hidden ? [...list, repoId] : list });
}

export function removeRepo(repoId: Id): void {
  const repo = getState().repos.find((r) => r.id === repoId);
  if (!repo) return;
  setState({
    dialog: {
      kind: "confirm",
      title: `Remove ${repo.name} from Tomo?`,
      body: "Tomo forgets the repository. Nothing on disk changes; worktrees with open terminals stay listed until you close them.",
      confirmLabel: "Remove",
          destructive: true,
      onConfirm: () => rpc("repo_remove", { repo_id: repoId }).catch(failToast("Remove repository failed")),
    },
  });
}

export function copyText(text: string, what = "Path"): void {
  navigator.clipboard.writeText(text).then(
    () => showStatus(`Copied ${what.toLowerCase()}`),
    () => toast({ level: "error", title: `Could not copy the ${what.toLowerCase()}`, detail: "clipboard unavailable" }),
  );
}

/** Finder shows this Mac only, so on a space of another machine the Finder actions copy the path there instead. */
export const revealLabel = (worktreeId: Id): string => {
  const machine = machineOf(worktreeId);
  return machine ? `copy path on ${machine}` : "reveal in finder";
};

export const editorLabel = (worktreeId: Id, editor: string): string => {
  const machine = machineOf(worktreeId);
  return machine ? `open in ${editor} on ${machine}` : `open in ${editor}`;
};

const pathIn = (root: string, relPath: string): string => (relPath.startsWith("/") ? relPath : relPath ? `${root}/${relPath}` : root);

/** The editor opens a path of another machine in its remote mode. An editor without one gets the path to paste. */
export function openOnMachine(machine: string, path: string, line: number | null = null): void {
  rpc("open_on_machine", { machine, path, line }).catch((e) => {
    setRowError(machineErrorKey(machine), { op: "open", message: errorText(e) });
    navigator.clipboard
      .writeText(path)
      .then(() => toast({ level: "warning", title: `Copied the path on ${machine}`, detail: errorText(e) }))
      .catch(() => toast({ level: "warning", title: `Could not open the path on ${machine}`, detail: errorText(e) }));
  });
}

export function openExternalFor(worktreeId: Id, target: "finder" | "editor", relPath = ""): void {
  const machine = machineOf(worktreeId);
  if (!machine) {
    rpc("open_external", { worktree_id: worktreeId, rel_path: relPath, target }).catch(failToast("Could not open"));
    return;
  }
  const root = getState().worktrees.find((w) => w.id === worktreeId)?.path ?? "";
  const path = pathIn(root, relPath);
  if (target === "finder") copyText(path, `Path on ${machine}`);
  else openOnMachine(machine, path);
}

export function renamePane(paneId: Id): void {
  const pane = getState().panes[paneId];
  if (!pane) return;
  setState({
    dialog: {
      kind: "prompt",
      title: "Rename pane",
      initial: pane.user_title ?? "",
      placeholder: pane.title,
      onSubmit: (value) => rpc("pane_rename", { pane_id: paneId, title: value.trim() || null }).catch(failToast("Rename failed")),
    },
  });
}

export function killPaneTree(paneId: Id): void {
  rpc("pane_kill_tree", { pane_id: paneId }).catch(failToast("Kill failed"));
}

/** Resumes the sleeping agent of a pane. See docs/sleeping-agents.md. */
export function wakePane(paneId: Id): void {
  rpc("pane_wake", { pane_id: paneId }).catch(failToast("Wake failed"));
}

export function setKeepAwake(paneId: Id, keep: boolean): void {
  rpc("pane_keep_awake", { pane_id: paneId, keep }).catch(failToast("Keep awake failed"));
}

export function splitPaneById(paneId: Id, direction: SplitDirection): void {
  rpcParsed("pane_split", paneResultSchema, { pane_id: paneId, direction, command: null })
    .then((r) => window.setTimeout(() => focusPane(r.pane.id), 50))
    .catch(failToast("Split failed"));
}

export async function setMetadata(worktreeId: Id, patch: Record<string, unknown>): Promise<void> {
  try {
    await rpc("metadata_set", { worktree_id: worktreeId, patch });
  } catch (e) {
    failToast("Worktree update failed")(e);
  }
}

export function promptMetadata(field: "display_name" | "tags", worktreeId?: Id): void {
  const w = worktreeId ? byId(worktreeId) : currentWorktree();
  if (!w) return;
  const labels = { display_name: "Display name", tags: "Tags (comma-separated)" };
  const initial = field === "tags" ? w.metadata.tags.join(", ") : (w.metadata[field] ?? "");
  setState({
    dialog: {
      kind: "prompt",
      title: labels[field],
      initial,
      onSubmit: (value) => {
        const trimmed = value.trim();
        const patch = field === "tags" ? { tags: parseTags(trimmed) } : { [field]: trimmed || null };
        setMetadata(w.id, patch);
      },
    },
  });
}

export function renameCurrentTab(): void {
  const s = getState();
  const tab = activeTab(s, s.ui.activeWorktreeId);
  if (tab) renameTab(tab);
}

/** Asks for the new title in a dialog. A pinned tab has no room to edit its title in place. */
export function renameTab(tab: Tab): void {
  setState({
    dialog: {
      kind: "prompt",
      title: "Rename tab",
      initial: tab.title,
      onSubmit: (value) => {
        if (value.trim()) rpc("tab_rename", { tab_id: tab.id, title: value.trim() }).catch(failToast("Rename failed"));
      },
    },
  });
}

export function openExternal(target: "finder" | "editor", relPath = ""): void {
  const w = currentWorktree();
  if (w) openExternalFor(w.id, target, relPath);
}

export const actions: Action[] = [
  { id: "home", label: "Home", run: () => setUi({ view: "home" }) },
  { id: "activity", label: "Since you left", run: () => showHomeSection("since") },
  { id: "palette", label: "Command palette", run: () => (getState().paletteOpen ? setState({ paletteOpen: false }) : openPalette()) },
  { id: "zoom_in", label: "Zoom in", run: () => applyZoom("in") },
  { id: "zoom_out", label: "Zoom out", run: () => applyZoom("out") },
  { id: "zoom_reset", label: "Reset zoom", run: () => applyZoom("reset") },
  { id: "next_attention", label: "Next attention item", run: nextAttention },
  { id: "next_needs_you", label: "Next space that needs you", run: goToNextNeedsYou },
  { id: "prev_worktree", label: "Previous worktree", run: () => cycleWorktree(-1) },
  { id: "next_worktree", label: "Next worktree", run: () => cycleWorktree(1) },
  { id: "new_terminal", label: "New terminal (split right)", run: () => splitPane("horizontal"), whenWorktree: true, offered: () => splitsAllowed(getState()) },
  { id: "split_vertical", label: "New terminal (split down)", run: () => splitPane("vertical"), whenWorktree: true, offered: () => splitsAllowed(getState()) },
  { id: "new_tab", label: "New tab", run: newTab, whenWorktree: true },
  { id: "close_pane", label: "Close pane", run: () => closePane(), whenWorktree: true },
  { id: "zoom_pane", label: "Zoom pane", run: () => toggleZoom(), whenWorktree: true },
  { id: "rename_tab", label: "Rename tab", run: renameCurrentTab, whenWorktree: true },
  { id: "next_tab", label: "Next tab", run: () => cycleTab(1), whenWorktree: true },
  { id: "prev_tab", label: "Previous tab", run: () => cycleTab(-1), whenWorktree: true },
  { id: "focus_left", label: "Focus pane left", run: () => focusDirection("left"), whenWorktree: true },
  { id: "focus_right", label: "Focus pane right", run: () => focusDirection("right"), whenWorktree: true },
  { id: "focus_up", label: "Focus pane up", run: () => focusDirection("up"), whenWorktree: true },
  { id: "focus_down", label: "Focus pane down", run: () => focusDirection("down"), whenWorktree: true },
  { id: "spawn_claude", label: "Start Claude here", run: () => spawnAgent("claude"), whenWorktree: true },
  { id: "spawn_codex", label: "Start Codex here", run: () => spawnAgent("codex"), whenWorktree: true },
  { id: "spawn_pi", label: "Start Pi here", run: () => spawnAgent("pi"), whenWorktree: true },
  { id: "spawn_opencode", label: "Start OpenCode here", run: () => spawnAgent("opencode"), whenWorktree: true },
  { id: "add_repo", label: "Add repository...", run: () => setState({ dialog: { kind: "add-repo" } }) },
  { id: "new_space", label: "New space", run: () => void newSpace() },
  { id: "reopen_space", label: "Reopen a space...", run: () => openReopenSpaces() },
  { id: "import_session", label: "Import an agent session...", run: () => openImportSessions() },
  { id: "close_space", label: "Close this space", whenWorktree: true, run: () => closeSpace(currentWorktree()) },
  { id: "create_worktree", label: "Create worktree...", run: () => setState({ dialog: { kind: "create-worktree", repoId: currentWorktree()?.repo_id } }) },
  { id: "refresh", label: "Refresh repositories and worktrees", run: () => rpc("worktree_refresh").then(() => undefined) },
  { id: "integrations", label: "Integration status...", run: () => setState({ dialog: { kind: "integrations" } }) },
  { id: "config_check", label: "Check config...", run: () => setState({ dialog: { kind: "config-check" } }) },
  { id: "hook_log", label: "Hook log...", run: () => setState({ dialog: { kind: "hook-log" } }) },
  { id: "set_display_name", label: "Set worktree display name...", run: () => promptMetadata("display_name"), whenWorktree: true },
  { id: "set_tags", label: "Set worktree tags...", run: () => promptMetadata("tags"), whenWorktree: true },
  { id: "open_editor", label: "Open worktree in editor", run: () => openExternal("editor"), whenWorktree: true },
  { id: "reveal_finder", label: "Reveal worktree in Finder", run: () => openExternal("finder"), whenWorktree: true },
  { id: "copy_path", label: "Copy worktree path", run: () => copyText(currentWorktree()?.path ?? ""), whenWorktree: true },
  { id: "clear_attention", label: "Clear all attention items", run: () => rpc("attention_clear").then(() => undefined) },
  { id: "archive_worktree", label: "Archive worktree...", run: () => archiveWorktree(currentWorktree()!.id), whenWorktree: true },
  { id: "restore_worktree", label: "Restore worktree", run: () => restoreWorktree(currentWorktree()!.id), whenWorktree: true, when: () => !!currentWorktree()?.archived_at_ms },
  { id: "close_tab", label: "Close tab", run: () => { const t = activeTab(getState(), getState().ui.activeWorktreeId); if (t) closeTab(t.id); }, whenWorktree: true },
  { id: "kill_pane_tree", label: "Kill process tree in pane", run: () => { const p = focusedPaneId(); if (p) killPaneTree(p); }, whenWorktree: true },
  { id: "refresh_git", label: "Refresh git status", run: () => rpc("git_summary", { worktree_id: currentWorktree()!.id }).then(() => undefined), whenWorktree: true },
  { id: "new_worktree_here", label: "New worktree in this repo...", run: () => setState({ dialog: { kind: "create-worktree", repoId: currentWorktree()!.repo_id } }), whenWorktree: true },
  { id: "hide_repo", label: "Hide this repo", run: () => setRepoHidden(currentWorktree()!.repo_id, true), whenWorktree: true, when: () => !getState().ui.hiddenRepos.includes(currentWorktree()?.repo_id ?? "") },
  { id: "unhide_repo", label: "Unhide this repo", run: () => setRepoHidden(currentWorktree()!.repo_id, false), whenWorktree: true, when: () => getState().ui.hiddenRepos.includes(currentWorktree()?.repo_id ?? "") },
  { id: "toggle_board", label: "Home: toggle board / list", run: () => setUi({ home: { ...getState().ui.home, view: getState().ui.home.view === "board" ? "list" : "board" }, view: "home" }) },
  { id: "show_archived", label: "Show archived worktrees", run: () => setUi({ showArchivedInSidebar: true, home: { ...getState().ui.home, showArchived: true } }) },
  { id: "hide_archived", label: "Hide archived worktrees", run: () => setUi({ showArchivedInSidebar: false, home: { ...getState().ui.home, showArchived: false } }) },
  { id: "clear_selection", label: "Clear selection", run: clearSelection, when: () => getState().selection.size > 0 },
  ...(["name", "recent", "created", "attention", "manual"] as SidebarSort[]).map((sort) => ({ id: `sort_${sort}`, label: `Sort sidebar by ${sort}`, run: () => setUi({ sidebarSort: sort }) })),
];

export function setAppearance(patch: Partial<Appearance>): void {
  setUi({ appearance: { ...getState().ui.appearance, ...patch } });
}

export function applyZoom(dir: "in" | "out" | "reset"): void {
  const zoom = stepZoom(getState().ui.appearance.zoom, dir);
  setAppearance({ zoom });
  showStatus(`Zoom ${Math.round(zoom * 100)}%`);
}

const COMMAND_GROUPS: Record<string, CommandGroup> = {
  home: "Navigation",
  activity: "Navigation",
  prev_worktree: "Navigation",
  next_worktree: "Navigation",
  next_needs_you: "Navigation",
  toggle_board: "Navigation",
  palette: "General",
  appearance: "General",
  zoom_in: "General",
  zoom_out: "General",
  zoom_reset: "General",
  theme_system: "General",
  theme_light: "General",
  theme_dark: "General",
  config_check: "General",
  hook_log: "General",
  new_tab: "Tabs",
  rename_tab: "Tabs",
  next_tab: "Tabs",
  prev_tab: "Tabs",
  close_tab: "Tabs",
  new_terminal: "Panes",
  split_vertical: "Panes",
  close_pane: "Panes",
  zoom_pane: "Panes",
  focus_left: "Panes",
  focus_right: "Panes",
  focus_up: "Panes",
  focus_down: "Panes",
  kill_pane_tree: "Panes",
  next_attention: "Agents",
  spawn_claude: "Agents",
  spawn_codex: "Agents",
  spawn_pi: "Agents",
  spawn_opencode: "Agents",
  integrations: "Agents",
  clear_attention: "Agents",
  new_space: "Spaces",
  reopen_space: "Spaces",
  import_session: "Spaces",
  close_space: "Spaces",
  add_repo: "Worktrees",
  create_worktree: "Worktrees",
  refresh: "Worktrees",
  set_display_name: "Worktrees",
  set_tags: "Worktrees",
  open_editor: "Worktrees",
  reveal_finder: "Worktrees",
  copy_path: "Worktrees",
  archive_worktree: "Worktrees",
  restore_worktree: "Worktrees",
  refresh_git: "Worktrees",
  new_worktree_here: "Worktrees",
  hide_repo: "Worktrees",
  unhide_repo: "Worktrees",
  show_archived: "Worktrees",
  hide_archived: "Worktrees",
  clear_selection: "Worktrees",
  sort_name: "Worktrees",
  sort_recent: "Worktrees",
  sort_created: "Worktrees",
  sort_attention: "Worktrees",
  sort_manual: "Worktrees",
};

export function allActions({ withUnoffered = false } = {}): Action[] {
  return [...actions, ...builtins.flatMap((a) => a.commands ?? []), ...moduleCommands()]
    .filter((a) => withUnoffered || !a.offered || a.offered())
    .map((a) => (a.group ? a : { ...a, group: COMMAND_GROUPS[a.id] }));
}

export function runAction(id: string, via: Via = "other"): void {
  track("command.ran", { command: id, via });
  const a = builtins.flatMap((addon) => addon.shortcuts?.(getState()) ?? []).find((x) => x.id === id) ?? allActions().find((x) => x.id === id);
  if (!a) return;
  if (a.whenWorktree && !currentWorktree()) {
    toast({ level: "info", title: "Open a worktree first" });
    return;
  }
  if (a.when && !a.when()) return;
  Promise.resolve(a.run()).catch(failToast(`${a.label} failed`));
}

export function worktreeAgentSummary(worktreeId: Id): string {
  return agentsOf(getState(), worktreeId)
    .map((a) => `${a.kind} ${a.state}`)
    .join(", ");
}

export const machineErrorKey = (name: string): Id => `machine:${name}`;

const machineFailed = (name: string, op: string) => (e: unknown) => setRowError(machineErrorKey(name), { op, message: errorText(e) });

export function dialMachine(name: string): void {
  setRowError(machineErrorKey(name), null);
  rpc("machine_dial", { name }).catch(machineFailed(name, "dial"));
}

export function removeMachine(m: Machine): void {
  setState({
    dialog: {
      kind: "confirm",
      title: `Remove ${m.name}?`,
      body: `Its spaces leave the sidebar. Its terminals and agents stay alive on ${m.name}, and come back when you add it again.`,
      confirmLabel: "Remove",
      destructive: true,
      onConfirm: () => void rpc("machine_remove", { name: m.name }).catch(machineFailed(m.name, "remove")),
    },
  });
}

export async function addMachine(name: string, target: string): Promise<void> {
  await rpc("machine_add", { name: name.trim(), target: target.trim() });
}
