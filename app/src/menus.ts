import { archiveWorktree, bulkAddTag, bulkArchive, bulkPromptTags, bulkRestore, closeOtherTabs, closePane, closeSpace, closeTab, pickSpaceIcon, copyText, killPaneTree, newTabIn, openExternalFor, openExternalUrl, openWorktree, promptMetadata, removeRepo, renamePane, restoreWorktree, setKeepAwake, setMetadata, setPinned, setRepoHidden, spawnAgent, wakePane } from "./actions";
import { openStartIn } from "./spaceOpeners";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { Archive, ArchiveRestore, ArrowRight, Check, Copy, ExternalLink, Folder, Pencil, Pin, PinOff, Plus, Shapes, Tag, Terminal, X, type LucideIcon } from "lucide-react";
import { createElement, type ReactNode } from "react";
import { machineOf } from "./spaces";
import { rpc } from "./api";
import { openFile } from "./editor/editor";
import { absolutePath } from "./editor/fileView";
import { builtins } from "./addons";
import { moveTab } from "./commands/discovery";
import { pinTab, sleepPane } from "./commands/panes";
import { renameInPlace } from "./sidebarActions";
import { shownPane } from "./layoutModel";
import type { MenuItem } from "./components/ui";
import { ProcessIcon } from "./ProcessIcon";
import { chordFor, effectiveBindings } from "./shortcuts";
import { clearSelection, failToast, getState, paneIds, setUi, type State } from "./store";
import type { AgentKind, Id, Pane, Repo, Tab, Worktree } from "./types";

const sep: MenuItem = { separator: true };

const icon = (Icon: LucideIcon): ReactNode => createElement(Icon, { className: "icon", "aria-hidden": true });

const shortcutIn = (s: State, id: string) => chordFor(id, effectiveBindings(s.config?.keybindings ?? {}));

/** `[what, value, label?]`: `what` names the value in the toast and is the label unless `label` is given; entries without a value drop out. */
type CopyEntry = [string, string | null | undefined, string?];

function copyMenu(entries: CopyEntry[]): MenuItem {
  const items = entries.flatMap(([what, value, label]): MenuItem[] => (value ? [{ label: label ?? what, run: () => copyText(value, what) }] : []));
  return { label: "Copy", icon: icon(Copy), disabled: items.length === 0, submenu: items };
}

export function editorName(command: string[] | undefined): string {
  const bin = (command ?? []).filter((arg) => !arg.startsWith("-") && !arg.includes("{")).pop();
  return bin?.split("/").pop() || "editor";
}

const capitalized = (word: string): string => word.charAt(0).toUpperCase() + word.slice(1);

/** "Open in Zed", or "Open in Zed on jimbo" for a space on another machine. */
export function openInLabel(worktreeId: Id, editor: string): string {
  const machine = machineOf(worktreeId);
  return `Open in ${editor === "editor" ? editor : capitalized(editor)}${machine ? ` on ${machine}` : ""}`;
}

/** Finder cannot show a folder on another machine, so there the item copies the path. */
export function revealInLabel(worktreeId: Id): string {
  const machine = machineOf(worktreeId);
  return machine ? `Copy path on ${machine}` : "Reveal in Finder";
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
    { label: "Edit tags…", run: () => promptMetadata("tags", w.id) },
  ];
}

/** What a new tab starts: an agent in its own tab, or a plain terminal. */
export type NewTabPick = AgentKind | "terminal";

declare module "./types" {
  interface UiState {
    /** The last thing the tab row's + started. A click on the + starts it again. */
    newTabPick?: NewTabPick;
  }
}

/** The New list, in the order of its keys: the agents by number, then a plain terminal by T. */
export const NEW_TAB_CHOICES: readonly { pick: NewTabPick; label: string; accel: string }[] = [
  { pick: "claude", label: "Claude Code", accel: "1" },
  { pick: "codex", label: "Codex", accel: "2" },
  { pick: "opencode", label: "OpenCode", accel: "3" },
  { pick: "pi", label: "Pi", accel: "4" },
  { pick: "terminal", label: "Terminal", accel: "t" },
];

/** The saved last pick, or the terminal when none is saved or the saved one is not known. */
export const lastNewTabPick = (saved: unknown): NewTabPick => NEW_TAB_CHOICES.find((c) => c.pick === saved)?.pick ?? "terminal";

export function startNewTab(pick: NewTabPick, worktreeId: Id): Promise<void> {
  return pick === "terminal" ? newTabIn(worktreeId) : spawnAgent(pick, worktreeId);
}

export interface NewTabOptions {
  disabled?: boolean;
  /** Saves the pick as `ui.newTabPick`, so a click on the + starts it again. */
  remember?: boolean;
  /** The pick that gets the light ground: what a click on the + starts. */
  marked?: NewTabPick;
}

const pickIcon = (pick: NewTabPick): ReactNode => (pick === "terminal" ? icon(Terminal) : createElement(ProcessIcon, { agent: pick, size: 14 }));

/**
 * What a new tab can hold: each agent with its mark and number key, a rule, then a terminal. The tab row's + flyout
 * and the New submenu of a space are this one list.
 */
export function newTabItems(worktreeId: Id, { disabled = false, remember = false, marked }: NewTabOptions = {}): MenuItem[] {
  const item = ({ pick, label, accel }: (typeof NEW_TAB_CHOICES)[number]): MenuItem => ({
    label,
    accel,
    disabled,
    icon: pickIcon(pick),
    className: pick === marked ? "menu-item-last" : undefined,
    run: () => {
      if (remember) setUi({ newTabPick: pick });
      void startNewTab(pick, worktreeId);
    },
  });
  return NEW_TAB_CHOICES.flatMap((c) => (c.pick === "terminal" ? [sep, item(c)] : [item(c)]));
}

/** The menu of a space: its row's right-click menu and its action list in the palette, item for item. */
export function worktreeMenu(w: Worktree, s: State = getState()): MenuItem[] {
  const archived = !!w.archived_at_ms;
  const busy = w.archiving;
  const live = w.exists && !archived && !busy;
  return [
    { label: busy ? "Archiving…" : "Open", icon: icon(ArrowRight), disabled: !w.exists || archived || busy, run: () => openWorktree(w.id) },
    { label: "New", icon: icon(Plus), disabled: !live, submenu: newTabItems(w.id, { disabled: !live }) },
    sep,
    ...worktreeDetailItems(w, s),
  ];
}

/** An Inbox row: Dismiss on top, above a rule, then the menu of the space. */
export function inboxRowMenu(w: Worktree, dismiss: () => void, s: State = getState()): MenuItem[] {
  return [{ label: "Dismiss", icon: icon(Check), run: dismiss }, sep, ...worktreeMenu(w, s)];
}

function worktreeDetailItems(w: Worktree, s: State): MenuItem[] {
  const archived = !!w.archived_at_ms;
  const busy = w.archiving;
  const pinned = s.ui.pinned.includes(w.id);
  return [
    { label: pinned ? "Unpin" : "Pin", icon: icon(pinned ? PinOff : Pin), run: () => setPinned(w.id, !pinned) },
    { label: "Rename…", icon: icon(Pencil), disabled: busy, run: () => renameInPlace(w.id) || promptMetadata("display_name", w.id) },
    { label: "Icon…", icon: icon(Shapes), disabled: busy, run: () => pickSpaceIcon(w.id) },
    { label: "Tags", icon: icon(Tag), disabled: busy, submenu: tagItems(s, w) },
    sep,
    { label: openInLabel(w.id, editorName(s.config?.editor_command)), icon: icon(ExternalLink), disabled: !w.exists || busy, run: () => openExternalFor(w.id, "editor") },
    { label: revealInLabel(w.id), icon: icon(machineOf(w.id) ? Copy : Folder), disabled: !w.exists || busy, run: () => openExternalFor(w.id, "finder") },
    copyMenu([
      ["Path", w.path],
      ["Branch", w.branch],
      ["Worktree ID", w.id],
    ]),
    sep,
    ...(w.tab_count > 0 ? [{ label: "Close space…", icon: icon(X), hint: "keeps files", disabled: busy, run: () => closeSpace(w) }] : []),
    ...(w.kind === "loose"
      ? []
      : [
          archived
            ? { label: "Restore", icon: icon(ArchiveRestore), disabled: busy, run: () => restoreWorktree(w.id) }
            : { label: "Archive…", icon: icon(Archive), hint: "keeps branch", danger: true, disabled: w.is_main || busy, run: () => archiveWorktree(w.id) },
        ]),
  ];
}

/** The header's overflow menu: the addon items first, then the space's own items. */
export function overflowMenu(w: Worktree, s: State = getState()): MenuItem[] {
  const acts = builtins.flatMap((a) => {
    const items = a.worktreeMenu?.(w, s) ?? [];
    return items.length ? [...items, sep] : [];
  });
  return [...acts, ...worktreeDetailItems(w, s)];
}

export function repoMenu(r: Repo, s: State = getState()): MenuItem[] {
  const hidden = s.ui.hiddenRepos.includes(r.id);
  const machine = machineOf(r.id);
  return [
    { label: "New worktree…", icon: icon(Plus), run: () => openStartIn({ repoId: r.id }) },
    sep,
    ...(machine ? [] : [{ label: "Reveal in Finder", icon: icon(Folder), run: () => revealRepo(r) }]),
    { label: machine ? `Copy path on ${machine}` : "Copy path", icon: icon(Copy), run: () => copyText(r.path) },
    sep,
    hidden ? { label: "Unhide repo", run: () => setRepoHidden(r.id, false) } : { label: "Hide repo", run: () => setRepoHidden(r.id, true) },
    { label: "Remove repo…", danger: true, run: () => removeRepo(r.id) },
  ];
}

export function bulkMenu(ids: Id[]): MenuItem[] {
  const s = getState();
  const ws = ids.map((id) => s.worktrees.find((w) => w.id === id)).filter((w): w is Worktree => !!w);
  const anyArchived = ws.some((w) => !!w.archived_at_ms);
  return [
    { label: `${ids.length} spaces`, disabled: true },
    sep,
    { label: "Set tags…", icon: icon(Tag), run: () => bulkPromptTags(ids) },
    { label: "Add tag…", icon: icon(Plus), run: () => bulkAddTag(ids) },
    sep,
    { label: "Archive…", icon: icon(Archive), hint: "keeps branch", danger: true, run: () => bulkArchive(ids) },
    ...(anyArchived ? [{ label: "Restore", icon: icon(ArchiveRestore), run: () => bulkRestore(ids) } as MenuItem] : []),
    sep,
    { label: "Clear selection", icon: icon(X), run: clearSelection },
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
    { label: "Rename", icon: icon(Pencil), shortcut: key("rename_tab"), run: rename },
    { label: t.pinned ? "Unpin tab" : "Pin tab", icon: icon(t.pinned ? PinOff : Pin), run: () => pinTab(t.id, !t.pinned) },
    sep,
    { label: "Move left", shortcut: key("move_tab_left"), disabled: idx <= 0 || tabs[idx - 1].pinned !== t.pinned, run: () => moveTab(t.id, -1) },
    { label: "Move right", shortcut: key("move_tab_right"), disabled: idx < 0 || idx >= tabs.length - 1 || tabs[idx + 1].pinned !== t.pinned, run: () => moveTab(t.id, 1) },
    sep,
    ...agentSleepItems(t, s),
    { label: "Close", icon: icon(X), shortcut: key("close_tab"), run: () => closeTab(t.id) },
    { label: "Close others", shortcut: key("close_other_tabs"), disabled: tabs.length < 2, run: () => closeOtherTabs(t.id) },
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
    { label: "Keep awake", checked: pane.keep_awake, run: () => setKeepAwake(pane.id, !pane.keep_awake) },
    { label: "Sleep now", disabled: busy, run: () => sleepPane(pane.id) },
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

function paneContext(s: State, paneId: Id) {
  const pane: Pane | undefined = s.panes[paneId];
  const tab = pane ? (s.tabs[pane.worktree_id] ?? []).find((t) => t.id === pane.tab_id) : undefined;
  const focused = !!pane && !!tab?.is_active && tab.active_pane_id === paneId && s.ui.view === "worktree" && s.ui.activeWorktreeId === pane.worktree_id;
  return { pane, key: (id: string) => (focused ? shortcutIn(s, id) : undefined) };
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
    { label: "Copy", icon: icon(Copy), shortcut: "⌘C", disabled: !ops.hasSelection, run: ops.copy },
    { label: "Paste", shortcut: "⌘V", run: ops.paste },
    { label: "Select all", run: ops.selectAll },
    { label: "Clear scrollback", run: ops.clear },
    sep,
    ...paneMenu(paneId, s),
  ];
}

export function paneMenu(paneId: Id, s: State = getState()): MenuItem[] {
  const { pane, key } = paneContext(s, paneId);
  return [
    ...(pane?.agent && pane.agent.state !== "exited" && s.agents[paneId]?.sleep === "asleep" ? [{ label: "Wake", run: () => wakePane(paneId) }, sep] : []),
    { label: "Rename…", icon: icon(Pencil), run: () => renamePane(paneId) },
    copyMenu([
      ["Folder", pane?.cwd],
      ["Session ID", pane?.agent?.session_ref],
    ]),
    sep,
    { label: "Kill process tree", danger: true, run: () => killPaneTree(paneId) },
    { label: "Close", icon: icon(X), shortcut: key("close_pane"), disabled: isLastPane(paneId, s), run: () => closePane(paneId) },
  ];
}

/** The menu of an agent or app line in the worktree hover card: its address, then its pane. */
export function liveLineMenu(worktreeId: Id, { url, paneId }: { url?: string; paneId?: Id }, s: State = getState()): MenuItem[] {
  const address: MenuItem[] = url ? [{ label: "Open ↗", icon: icon(ExternalLink), run: () => openExternalUrl(url) }, copyMenu([["URL", url]])] : [];
  const pane: MenuItem[] = paneId
    ? [
        { label: "Go to tab", icon: icon(ArrowRight), run: () => void openWorktree(worktreeId, paneId) },
        sep,
        { label: "Kill process tree", danger: true, run: () => killPaneTree(paneId) },
        { label: "Close", icon: icon(X), disabled: isLastPane(paneId, s), run: () => closePane(paneId) },
      ]
    : [];
  return address.length > 0 && pane.length > 0 ? [...address, sep, ...pane] : [...address, ...pane];
}

export function editorMenu(paneId: Id, s: State = getState()): MenuItem[] {
  const { pane, key } = paneContext(s, paneId);
  const rel = pane?.editor?.path ?? "";
  const root = s.worktrees.find((w) => w.id === pane?.worktree_id)?.path ?? "";
  return [
    { label: "Save", shortcut: key("editor_save"), run: () => void import("./editor/cm").then((m) => m.save(paneId)) },
    sep,
    { label: openInLabel(pane?.worktree_id ?? "", editorName(s.config?.editor_command)), icon: icon(ExternalLink), disabled: !pane, run: () => openPaneFileExternally(pane!.worktree_id, rel) },
    { label: revealInLabel(pane?.worktree_id ?? ""), icon: icon(Folder), disabled: !pane, run: () => revealPaneFile(pane!.worktree_id, rel) },
    copyMenu([
      ["Path", root && rel ? absolutePath(root, rel) : null],
      ["Relative path", rel.startsWith("/") ? null : rel],
    ]),
    sep,
    { label: "Close", icon: icon(X), shortcut: key("close_pane"), disabled: isLastPane(paneId, s), run: () => closePane(paneId) },
  ];
}

export function fileMenu(w: Worktree, relPath: string): MenuItem[] {
  const abs = relPath ? `${w.path}/${relPath}` : w.path;
  return [
    ...(relPath ? [{ label: "Open in Tomo", icon: icon(ArrowRight), run: () => void openFile(w.id, relPath) }] : []),
    { label: openInLabel(w.id, editorName(getState().config?.editor_command)), icon: icon(ExternalLink), run: () => openExternalFor(w.id, "editor", relPath) },
    { label: revealInLabel(w.id), icon: icon(Folder), run: () => openExternalFor(w.id, "finder", relPath) },
    sep,
    { label: "Copy path", icon: icon(Copy), run: () => copyText(abs) },
    { label: "Copy relative path", disabled: !relPath, run: () => copyText(relPath, "Relative path") },
  ];
}
