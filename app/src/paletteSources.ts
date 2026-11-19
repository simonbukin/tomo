import { track } from "./insights";
import { activateTab, allActions, focusPane, openWorktree, runAction, wakePane } from "./actions";
import { openFile } from "./editor/editor";
import { builtins } from "./addons";
import { menuEntries, type PaletteEntry } from "./paletteModel";
import { repoMenu, worktreeMenu } from "./menus";
import type { LocalGroup, Scope } from "./searchModel";
import { chordFor, effectiveBindings } from "./shortcuts";
import { getState, repoName, setState, setUi, visibleRepos, type State } from "./store";
import { KIND_LABEL, type FsEntry, type Worktree } from "./types";

export const FILES_KEY = "files";

export function fileEntries(worktreeId: string, files: FsEntry[]): PaletteEntry[] {
  return files.map((f) => ({ key: `file:${f.rel_path}`, label: f.rel_path, run: () => void openFile(worktreeId, f.rel_path) }));
}

function addonEntries(s: State, w: Worktree, context: boolean): PaletteEntry[] {
  return builtins.flatMap((a) => a.paletteEntries?.(s, w, context) ?? []);
}

export function worktreeChildren(s: State, w: Worktree): PaletteEntry[] {
  const key = `wt:${w.id}`;
  const [open, ...rest] = menuEntries(worktreeMenu(w, s), key);
  const extras = w.exists && !w.archived_at_ms ? addonEntries(s, w, false) : [];
  return open ? [open, ...extras, ...rest] : [...extras, ...rest];
}

const current = (s: State): Worktree | null => (s.ui.view === "worktree" ? (s.worktrees.find((w) => w.id === s.ui.activeWorktreeId) ?? null) : null);

/** Context items for the worktree on screen, live agents, addon context items, and every command. */
function commandEntries(s: State): PaletteEntry[] {
  const here = current(s);
  const bindings = effectiveBindings(s.config?.keybindings ?? {});
  const byWorktree = new Map(s.worktrees.map((w) => [w.id, w]));
  const tabs: PaletteEntry[] = here
    ? (s.tabs[here.id] ?? []).map((t) => ({ key: `tab:${t.id}`, label: `tab ${t.title}`, hint: t.is_active ? "current" : "tabs", context: true, run: () => activateTab(t.id) }))
    : [];
  const panes: PaletteEntry[] = here
    ? Object.values(s.panes)
        .filter((p) => p.worktree_id === here.id && !(p.agent && p.agent.state !== "exited"))
        .map((p) => ({ key: `pane:${p.id}`, label: `pane ${p.user_title ?? p.title}`, hint: s.tabs[here.id]?.find((t) => t.id === p.tab_id)?.title, context: true, run: () => void focusPane(p.id) }))
    : [];
  const agents: PaletteEntry[] = Object.values(s.agents).flatMap((a) => {
    const w = byWorktree.get(a.worktree_id);
    if (!w || a.state === "exited" || !s.panes[a.pane_id]) return [];
    const asleep = a.sleep === "asleep";
    const run = async () => {
      await openWorktree(w.id);
      await focusPane(a.pane_id);
      if (asleep) wakePane(a.pane_id);
    };
    const label = `${asleep ? "wake" : "focus"} ${KIND_LABEL[a.kind]} · ${w.name}`;
    return [{ key: `agent:${a.pane_id}`, label, agent: a.kind, hint: a.sleep ? "sleeping" : a.state, context: w.id === here?.id, run: () => void run() }];
  });
  const contextual = here ? addonEntries(s, here, true) : [];
  const commands: PaletteEntry[] = allActions()
    .filter((a) => (!a.whenWorktree || !!here) && (!a.when || a.when()))
    .map((a) => ({ key: `cmd:${a.id}`, label: a.label, hint: a.group?.toLowerCase(), shortcut: chordFor(a.id, bindings), run: () => runAction(a.id, "palette") }));
  return [...tabs, ...panes, ...agents, ...contextual, ...commands];
}

/** Worktrees, found by name, repo, branch, or tag, and repos. */
function placeEntries(s: State): PaletteEntry[] {
  const here = current(s);
  const worktrees: PaletteEntry[] = s.worktrees.map((w) => ({
    key: `wt:${w.id}`,
    label: w.name,
    hint: [repoName(s, w.repo_id), w.branch, ...w.metadata.tags.map((t) => `#${t}`), w.archived_at_ms ? "archived" : null].filter(Boolean).join(" · "),
    context: w.id === here?.id,
    children: () => worktreeChildren(getState(), w),
  }));
  const repos: PaletteEntry[] = visibleRepos(s).map((r) => ({ key: `repo:${r.id}`, label: r.name, hint: `repo · ${r.path}`, children: () => menuEntries(repoMenu(r, getState()), `repo:${r.id}`) }));
  return [...worktrees, ...repos];
}

/** One entry for each tag. Enter lists the worktrees that carry it. */
function tagEntries(s: State): PaletteEntry[] {
  const tags = [...new Set(s.worktrees.flatMap((w) => w.metadata.tags))].sort();
  return tags.map((tag) => {
    const tagged = placeEntries(s).filter((e) => s.worktrees.some((w) => `wt:${w.id}` === e.key && w.metadata.tags.includes(tag)));
    return { key: `tag:${tag}`, label: `#${tag}`, hint: `${tagged.length} ${tagged.length === 1 ? "worktree" : "worktrees"}`, children: () => tagged };
  });
}

/** Every palette source: context items for the worktree on screen, then commands, agents, worktrees, and repos. */
export function paletteEntries(s: State): PaletteEntry[] {
  return [...commandEntries(s), ...placeEntries(s)];
}

/** The groups that the store answers at once, for one scope. */
export function localGroups(s: State, scope: Scope): LocalGroup[] {
  const commands: LocalGroup = { id: "commands", label: "Commands", entries: commandEntries(s), scope: "commands" };
  if (scope === "commands") return [commands];
  if (scope === "tags") return [{ id: "tags", label: "Tags", entries: tagEntries(s) }];
  if (scope !== "all") return [];
  const addons = builtins.flatMap((a) => a.searchSources ?? []).map((g) => ({ id: g.id, label: g.label, entries: g.entries(s) }));
  return [commands, { id: "worktrees", label: "Worktrees", entries: placeEntries(s) }, ...addons];
}

export function openPalette(start: true | "files" = true): void {
  track("palette.opened");
  setUi({});
  setState({ paletteOpen: start });
}
