import { archiveWorktree, bulkAddTag, bulkArchive, bulkPromptTags, bulkRestore, closeOtherTabs, closePane, closeSpace, closeTab, copyText, editorLabel, killPaneTree, newTabIn, newTerminalIn, openExternalFor, openExternalUrl, openWorktree, promptMetadata, removeRepo, renamePane, restoreWorktree, revealLabel, setKeepAwake, setMetadata, setPinned, setRepoHidden, spawnAgent, wakePane } from "./actions";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { machineOf } from "./spaces";
import { rpc } from "./api";
import { openFile } from "./editor/editor";
import { absolutePath } from "./editor/fileView";
import { builtins } from "./addons";
import { moveTab } from "./commands/discovery";
import { pinTab, sleepPane } from "./commands/panes";
import { shownPane } from "./layoutModel";
import type { MenuItem } from "./components/ui";
import { chordFor, effectiveBindings } from "./shortcuts";
import { clearSelection, failToast, getState, paneIds, setState, type State } from "./store";
import type { Id, Repo, Tab, Worktree } from "./types";

const sep: MenuItem = { separator: true };

const shortcutIn = (s: State, id: string) => chordFor(id, effectiveBindings(s.config?.keybindings ?? {}));

/** `[what, value, label?]`: `what` names the value in the toast; entries without a value drop out. */
type CopyEntry = [string, string | null | undefined, string?];

function copyMenu(entries: CopyEntry[]): MenuItem {
  const items = entries.flatMap(([what, value, label]): MenuItem[] => (value ? [{ label: label ?? what.toLowerCase(), run: () => copyText(value, what) }] : []));
  return { label: "copy", disabled: items.length === 0, submenu: items };
}

export function editorName(command: string[] | undefined): string {
  const bin = (command ?? []).filter((arg) => !arg.startsWith("-") && !arg.includes("{")).pop();
  return bin?.split("/").pop() || "editor";
}

/** Opens the file of a pane in the external editor. A file outside the worktree has an absolute stored path. */
export function openPaneFileExternally(worktreeId: Id, stored: string): void {
  if (stored.startsWith("/") && !machineOf(worktreeId)) void rpc("open_location", { path: stored, line: null, col: null }).catch(failToast("Could not open the file"));
  else openExternalFor(worktreeId, "editor", stored);
}

function revealPaneFile(worktreeId: Id, stored: string): void {
  if (stored.startsWith("/") && !machineOf(worktreeId)) void revealItemInDir(stored).catch(failToast("Could not reveal the file"));
  else openExternalFor(worktreeId, "finder", stored);
}

export function toggledTag(tags: string[], tag: string): string[] {
  return tags.includes(tag) ? tags.filter((t) => t !== tag) : [...tags, tag];
}

function tagItems(s: State, w: Worktree): MenuItem[] {
  const known = [...new Set(s.worktrees.flatMap((x) => x.metadata.tags))].sort();
  return [
    ...known.map((tag) => ({ label: tag, checked: w.metadata.tags.includes(tag), run: () => setMetadata(w.id, { tags: toggledTag(w.metadata.tags, tag) }) })),
    ...(known.length ? [sep] : []),
    { label: "edit tags...", run: () => promptMetadata("tags", w.id) },
  ];
}

export function worktreeMenu(w: Worktree, s: State = getState()): MenuItem[] {
  const archived = !!w.archived_at_ms;
  const busy = w.archiving;
  const live = w.exists && !archived && !busy;
  return [
    { label: busy ? "archiving..." : "open", disabled: !w.exists || archived || busy, run: () => openWorktree(w.id) },
    { label: "new tab", disabled: !live, run: () => newTabIn(w.id) },
    { label: "new terminal", disabled: !live, run: () => newTerminalIn(w.id) },
    { label: "new claude", disabled: !live, run: () => spawnAgent("claude", w.id) },
    { label: "new codex", disabled: !live, run: () => spawnAgent("codex", w.id) },
    { label: "new pi", disabled: !live, run: () => spawnAgent("pi", w.id) },
    { label: "new opencode", disabled: !live, run: () => spawnAgent("opencode", w.id) },
    sep,
    ...worktreeDetailItems(w, s),
  ];
}

function worktreeDetailItems(w: Worktree, s: State): MenuItem[] {
  const archived = !!w.archived_at_ms;
  const busy = w.archiving;
  const pinned = s.ui.pinned.includes(w.id);
  return [
    { label: pinned ? "unpin" : "pin", run: () => setPinned(w.id, !pinned) },
    { label: "tags", disabled: busy, submenu: tagItems(s, w) },
    { label: "rename...", disabled: busy, run: () => promptMetadata("display_name", w.id) },
    sep,
    { label: editorLabel(w.id, editorName(s.config?.editor_command)), disabled: !w.exists || busy, run: () => openExternalFor(w.id, "editor") },
    { label: revealLabel(w.id), disabled: !w.exists || busy, run: () => openExternalFor(w.id, "finder") },
    copyMenu([
      ["Path", w.path],
      ["Branch", w.branch],
      ["Worktree ID", w.id],
    ]),
    sep,
    ...(w.tab_count > 0 ? [{ label: "close space...", disabled: busy, run: () => closeSpace(w) }] : []),
    ...(w.kind === "loose"
      ? []
      : [
          archived
            ? { label: "restore", disabled: busy, run: () => restoreWorktree(w.id) }
            : { label: "archive...", danger: true, disabled: w.is_main || busy, run: () => archiveWorktree(w.id) },
        ]),
  ];
}

export function overflowMenu(w: Worktree, s: State = getState()): MenuItem[] {
  const acts = builtins.flatMap((a) => {
    const items = a.worktreeMenu?.(w, s) ?? [];
    return items.length ? [...items, sep] : [];
  });
  return [...acts, ...worktreeDetailItems(w, s)];
}

export function repoMenu(r: Repo, s: State = getState()): MenuItem[] {
  const hidden = s.ui.hiddenRepos.includes(r.id);
  return [
    { label: "new worktree...", run: () => setState({ dialog: { kind: "create-worktree", repoId: r.id } }) },
    sep,
    ...(machineOf(r.id) ? [] : [{ label: "reveal in finder", run: () => revealRepo(r) }]),
    { label: machineOf(r.id) ? `copy path on ${machineOf(r.id)}` : "copy path", run: () => copyText(r.path) },
    sep,
    hidden ? { label: "unhide repo", run: () => setRepoHidden(r.id, false) } : { label: "hide repo", run: () => setRepoHidden(r.id, true) },
    { label: "remove repo", danger: true, run: () => removeRepo(r.id) },
  ];
}

export function bulkMenu(ids: Id[]): MenuItem[] {
  const s = getState();
  const ws = ids.map((id) => s.worktrees.find((w) => w.id === id)).filter((w): w is Worktree => !!w);
  const anyArchived = ws.some((w) => !!w.archived_at_ms);
  return [
    { label: `${ids.length} worktrees`, disabled: true },
    sep,
    { label: "set tags...", run: () => bulkPromptTags(ids) },
    { label: "add tag...", run: () => bulkAddTag(ids) },
    sep,
    { label: "archive...", danger: true, run: () => bulkArchive(ids) },
    ...(anyArchived ? [{ label: "restore", run: () => bulkRestore(ids) } as MenuItem] : []),
    sep,
    { label: "clear selection", run: clearSelection },
  ];
}

function revealRepo(r: Repo): void {
  const main = getState().worktrees.find((w) => w.repo_id === r.id && w.is_main) ?? getState().worktrees.find((w) => w.repo_id === r.id);
  if (main) openExternalFor(main.id, "finder");
}

export function tabMenu(t: Tab, rename: () => void, s: State = getState()): MenuItem[] {
  const tabs = s.tabs[t.worktree_id] ?? [];
  const idx = tabs.findIndex((x) => x.id === t.id);
  const key = (id: string) => (t.is_active ? shortcutIn(s, id) : undefined);
  return [
    { label: "rename", shortcut: key("rename_tab"), run: rename },
    { label: t.pinned ? "unpin tab" : "pin tab", run: () => pinTab(t.id, !t.pinned) },
    sep,
    { label: "move left", shortcut: key("move_tab_left"), disabled: idx <= 0 || tabs[idx - 1].pinned !== t.pinned, run: () => moveTab(t.id, -1) },
    { label: "move right", shortcut: key("move_tab_right"), disabled: idx < 0 || idx >= tabs.length - 1 || tabs[idx + 1].pinned !== t.pinned, run: () => moveTab(t.id, 1) },
    sep,
    ...agentSleepItems(t, s),
    { label: "close", shortcut: key("close_tab"), run: () => closeTab(t.id) },
    { label: "close others", shortcut: key("close_other_tabs"), disabled: tabs.length < 2, run: () => closeOtherTabs(t.id) },
  ];
}

/** Keep awake and Sleep now, for a tab whose pane runs an agent. Sleep now refuses an agent at work. */
function agentSleepItems(t: Tab, s: State): MenuItem[] {
  const paneId = shownPane(t);
  const pane = paneId ? s.panes[paneId] : undefined;
  const agent = paneId ? s.agents[paneId] : undefined;
  if (!pane || !agent || agent.state === "exited" || agent.state === "dead") return [];
  const busy = agent.state === "working" || agent.state === "waiting" || !!agent.sleep;
  return [
    { label: "keep awake", checked: pane.keep_awake, run: () => setKeepAwake(pane.id, !pane.keep_awake) },
    { label: "sleep now", disabled: busy, run: () => sleepPane(pane.id) },
    sep,
  ];
}

/** The last pane of the last tab cannot close: the worktree view would open a new one at once. */
export function isLastPane(paneId: Id, s: State = getState()): boolean {
  const pane = s.panes[paneId];
  if (!pane) return false;
  const tabs = s.tabs[pane.worktree_id] ?? [];
  return tabs.length <= 1 && tabs.every((t) => paneIds(t.layout).length <= 1);
}

const SPAWN_AGENTS = ["claude", "codex", "pi", "opencode"] as const;

/** A new tab: a terminal or an agent. */
export function spawnMenu(worktreeId: Id, s: State = getState()): MenuItem[] {
  return [
    { label: "terminal", shortcut: shortcutIn(s, "new_tab"), run: () => newTabIn(worktreeId) },
    ...SPAWN_AGENTS.map((kind): MenuItem => ({ label: kind, run: () => spawnAgent(kind, worktreeId) })),
  ];
}

function paneContext(s: State, paneId: Id) {
  const pane = s.panes[paneId];
  const tab = pane ? (s.tabs[pane.worktree_id] ?? []).find((t) => t.id === pane.tab_id) : undefined;
  const focused = !!pane && !!tab?.is_active && tab.active_pane_id === paneId && s.ui.view === "worktree" && s.ui.activeWorktreeId === pane.worktree_id;
  return { pane, tab, key: (id: string) => (focused ? shortcutIn(s, id) : undefined) };
}

export interface TerminalOps {
  hasSelection: boolean;
  copy: () => void;
  paste: () => void;
  selectAll: () => void;
  clear: () => void;
}

export function terminalMenu(paneId: Id, ops: TerminalOps, s: State = getState()): MenuItem[] {
  return [
    { label: "copy", shortcut: "⌘C", disabled: !ops.hasSelection, run: ops.copy },
    { label: "paste", shortcut: "⌘V", run: ops.paste },
    { label: "select all", run: ops.selectAll },
    { label: "clear scrollback", run: ops.clear },
    sep,
    ...paneMenu(paneId, s),
  ];
}

export function paneMenu(paneId: Id, s: State = getState()): MenuItem[] {
  const { pane, key } = paneContext(s, paneId);
  return [
    ...(pane?.agent && pane.agent.state !== "exited" && s.agents[paneId]?.sleep === "asleep" ? [{ label: "wake", run: () => wakePane(paneId) }, sep] : []),
    { label: "rename pane...", run: () => renamePane(paneId) },
    copyMenu([
      ["CWD", pane?.cwd],
      ["Session ID", pane?.agent?.session_ref],
    ]),
    sep,
    { label: "kill process tree", danger: true, run: () => killPaneTree(paneId) },
    { label: "close", shortcut: key("close_pane"), disabled: isLastPane(paneId, s), run: () => closePane(paneId) },
  ];
}

/** The menu of an agent or app line in the worktree hover card: its address, then its pane. */
export function liveLineMenu(worktreeId: Id, { url, paneId }: { url?: string; paneId?: Id }, s: State = getState()): MenuItem[] {
  const address: MenuItem[] = url
    ? [{ label: "open", run: () => openExternalUrl(url) }, copyMenu([["URL", url]])]
    : [];
  const pane: MenuItem[] = paneId
    ? [
        { label: "go to pane", run: () => void openWorktree(worktreeId, paneId) },
        sep,
        { label: "kill process tree", danger: true, run: () => killPaneTree(paneId) },
        { label: "close pane", disabled: isLastPane(paneId, s), run: () => closePane(paneId) },
      ]
    : [];
  return address.length > 0 && pane.length > 0 ? [...address, sep, ...pane] : [...address, ...pane];
}

export function editorMenu(paneId: Id, s: State = getState()): MenuItem[] {
  const { pane, key } = paneContext(s, paneId);
  const rel = pane?.editor?.path ?? "";
  const root = s.worktrees.find((w) => w.id === pane?.worktree_id)?.path ?? "";
  return [
    { label: "save", shortcut: key("editor_save"), run: () => void import("./editor/cm").then((m) => m.save(paneId)) },
    sep,
    { label: editorLabel(pane?.worktree_id ?? "", editorName(s.config?.editor_command)), disabled: !pane, run: () => openPaneFileExternally(pane!.worktree_id, rel) },
    { label: revealLabel(pane?.worktree_id ?? ""), disabled: !pane, run: () => revealPaneFile(pane!.worktree_id, rel) },
    copyMenu([
      ["Path", root && rel ? absolutePath(root, rel) : null],
      ["Relative path", rel.startsWith("/") ? null : rel, "relative path"],
    ]),
    sep,
    { label: "close", shortcut: key("close_pane"), disabled: isLastPane(paneId, s), run: () => closePane(paneId) },
  ];
}

export function fileMenu(w: Worktree, relPath: string): MenuItem[] {
  const abs = relPath ? `${w.path}/${relPath}` : w.path;
  return [
    ...(relPath ? [{ label: "open in Tomo", run: () => void openFile(w.id, relPath) }] : []),
    { label: editorLabel(w.id, editorName(getState().config?.editor_command)), run: () => openExternalFor(w.id, "editor", relPath) },
    { label: revealLabel(w.id), run: () => openExternalFor(w.id, "finder", relPath) },
    sep,
    { label: "copy path", run: () => copyText(abs) },
    { label: "copy relative path", disabled: !relPath, run: () => copyText(relPath, "Relative path") },
  ];
}
