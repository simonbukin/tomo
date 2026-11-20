import { Folder } from "lucide-react";
import { createElement } from "react";
import { track } from "./insights";
import { activateTab, allActions, focusPane, openWorktree, runAction, wakePane } from "./actions";
import { openFile } from "./editor/editor";
import { builtins } from "./addons";
import { menuEntries, type PaletteEntry } from "./paletteModel";
import { fileMenu, repoMenu, worktreeMenu } from "./menus";
import { effectiveState } from "./glyphs";
import { needsContextOf, needsYouOf, spaceNeed } from "./needsYou";
import { question } from "./rowModel";
import type { LocalGroup, Scope } from "./searchModel";
import { chordFor, effectiveBindings } from "./shortcuts";
import { closedSpaces, machineOf } from "./spaces";
import { agentsOf, getState, repoName, setState, setUi, visibleRepos, type PaletteStart, type State } from "./store";
import { KIND_LABEL, type FsEntry, type Worktree } from "./types";
import type { SearchHit } from "./generated";

export const FILES_KEY = "files";

/** The rows of the file scope before anything is typed: the files of the space on screen, newest change first. */
export function fileEntries(w: Worktree, files: FsEntry[]): PaletteEntry[] {
  return files.map((f) => ({ key: `file:${f.rel_path}`, label: f.rel_path, mono: true, lead: { kind: "file" }, run: () => void openFile(w.id, f.rel_path), actions: () => menuEntries(fileMenu(w, f.rel_path), `file:${f.rel_path}`) }));
}

function addonEntries(s: State, w: Worktree, context: boolean): PaletteEntry[] {
  return builtins.flatMap((a) => a.paletteEntries?.(s, w, context) ?? []);
}

/** The action list of a space: its row's right-click menu, item for item and in the same order. */
export function worktreeChildren(s: State, w: Worktree): PaletteEntry[] {
  return menuEntries(worktreeMenu(w, s), `wt:${w.id}`);
}

const current = (s: State): Worktree | null => (s.ui.view === "worktree" ? (s.worktrees.find((w) => w.id === s.ui.activeWorktreeId) ?? null) : null);

/** "Higashiura", or "Ōita on jimbo" for a space on another machine. */
export function placeName(s: Pick<State, "worktrees">, worktreeId: string | null | undefined): string | undefined {
  if (!worktreeId) return undefined;
  const name = s.worktrees.find((w) => w.id === worktreeId)?.name;
  const machine = machineOf(worktreeId);
  return machine ? `${name ?? worktreeId} on ${machine}` : name;
}

/** What a space waits for, in the words of the Inbox: "claude asks for a review". */
export function needSentence(s: State, w: Worktree): string | undefined {
  const cause = spaceNeed(w, needsContextOf(s));
  if (!cause) return undefined;
  const agents = agentsOf(s, w.id);
  const name = (kind: keyof typeof KIND_LABEL | null | undefined) => (kind ? KIND_LABEL[kind].toLowerCase() : "an agent");
  if (cause.need === "waiting") {
    const waiting = agents.find((a) => a.state === "waiting");
    return (waiting && question(waiting, s.attention)) ?? `${name(waiting?.kind)} waits for you`;
  }
  if (cause.need === "review") {
    const item = s.attention.find((a) => a.worktree_id === w.id && a.kind === "checkpoint" && a.resolved_at_ms == null);
    return `${name(item?.agent_kind)} asks for a review`;
  }
  const dead = Object.values(s.agents).find((a) => a.worktree_id === w.id && effectiveState(a) === "dead");
  return `${name(dead?.kind)} exited`;
}

function spaceEntry(s: State, w: Worktree, here: Worktree | null): PaletteEntry {
  return {
    key: `wt:${w.id}`,
    label: w.name,
    sub: w.branch ?? undefined,
    subMono: true,
    hint: [repoName(s, w.repo_id), w.branch, ...w.metadata.tags.map((t) => `#${t}`), w.archived_at_ms ? "archived" : null].filter(Boolean).join(" "),
    lead: { kind: "space", id: w.id, name: w.name },
    at: w.last_active_ms ?? undefined,
    context: w.id === here?.id,
    run: w.exists && !w.archived_at_ms ? () => void openWorktree(w.id) : undefined,
    actions: () => worktreeChildren(getState(), w),
    children: w.exists && !w.archived_at_ms ? undefined : () => worktreeChildren(getState(), w),
  };
}

/** Context items for the worktree on screen, live agents, addon context items, and every command. */
function commandEntries(s: State): PaletteEntry[] {
  const here = current(s);
  const bindings = effectiveBindings(s.config?.keybindings ?? {});
  const byWorktree = new Map(s.worktrees.map((w) => [w.id, w]));
  const tabs: PaletteEntry[] = here
    ? (s.tabs[here.id] ?? []).map((t) => ({ key: `tab:${t.id}`, label: `Tab ${t.title}`, hint: t.is_active ? "current" : "tabs", lead: { kind: "command" }, context: true, run: () => activateTab(t.id) }))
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
    const label = `${asleep ? "Wake" : "Go to"} ${KIND_LABEL[a.kind]} in ${w.name}`;
    return [{ key: `agent:${a.pane_id}`, label, agent: a.kind, hint: a.sleep ? "sleeping" : a.state, context: w.id === here?.id, run: () => void run() }];
  });
  const contextual = here ? addonEntries(s, here, true) : [];
  const commands: PaletteEntry[] = allActions()
    .filter((a) => (!a.whenWorktree || !!here) && (!a.when || a.when()))
    .map((a) => ({ key: `cmd:${a.id}`, label: a.label, hint: a.group?.toLowerCase(), lead: { kind: "command" }, shortcut: chordFor(a.id, bindings), run: () => runAction(a.id, "palette") }));
  return [...tabs, ...agents, ...contextual, ...commands];
}

const folderIcon = createElement(Folder, { className: "icon", "aria-hidden": true });

/** Spaces, found by name, repo, branch, or tag, and repos. */
function placeEntries(s: State): PaletteEntry[] {
  const here = current(s);
  const repos: PaletteEntry[] = visibleRepos(s).map((r) => ({
    key: `repo:${r.id}`,
    label: r.name,
    sub: r.path,
    subMono: true,
    hint: "repo",
    lead: { kind: "icon", icon: folderIcon },
    children: () => menuEntries(repoMenu(r, getState()), `repo:${r.id}`),
    actions: () => menuEntries(repoMenu(r, getState()), `repo:${r.id}`),
  }));
  return [...s.worktrees.map((w) => spaceEntry(s, w, here)), ...repos];
}

/** One entry for each tag. Enter lists the spaces that carry it. */
function tagEntries(s: State): PaletteEntry[] {
  const tags = [...new Set(s.worktrees.flatMap((w) => w.metadata.tags))].sort();
  const here = current(s);
  return tags.map((tag) => {
    const tagged = s.worktrees.filter((w) => w.metadata.tags.includes(tag)).map((w) => spaceEntry(s, w, here));
    return { key: `tag:${tag}`, label: `#${tag}`, sub: `${tagged.length} ${tagged.length === 1 ? "space" : "spaces"}`, children: () => tagged };
  });
}

/**
 * A daemon hit as a palette row. A terminal line or a session message is the label, in its own font. Inside its
 * scope, a terminal line carries the space's tile and says where it is on a second line; among everything, it
 * carries the terminal glyph and says where inline.
 */
export function hitEntry(s: State, hit: SearchHit, scoped: boolean, open: () => void): PaletteEntry {
  const where = placeName(s, hit.worktree_id);
  const w = hit.worktree_id ? s.worktrees.find((x) => x.id === hit.worktree_id) : undefined;
  const tile = w ? ({ kind: "space", id: w.id, name: w.name } as const) : undefined;
  const base = { key: hit.key, at: hit.at_ms ?? undefined, run: open };
  const t = hit.target;
  switch (t.kind) {
    case "file":
      return { ...base, label: hit.label, mono: true, sub: where, lead: { kind: "file" }, actions: w ? () => menuEntries(fileMenu(w, t.path), `file:${hit.key}`) : undefined };
    case "pane": {
      const said = [hit.label, where].filter(Boolean).join(", ");
      return scoped ? { ...base, label: hit.snippet ?? hit.label, mono: true, where: said, lead: tile ?? { kind: "terminal" } } : { ...base, label: hit.snippet ?? hit.label, mono: true, sub: said, lead: { kind: "terminal" } };
    }
    case "session":
      return { ...base, label: hit.snippet ?? hit.label, sub: [KIND_LABEL[t.agent].toLowerCase(), where].filter(Boolean).join(", "), lead: tile ?? { kind: "command" } };
    case "activity":
      return { ...base, label: hit.label, sub: where, lead: tile ?? { kind: "command" } };
  }
}

/** Every palette source: context items for the worktree on screen, then commands, agents, worktrees, and repos. */
export function paletteEntries(s: State): PaletteEntry[] {
  return [...commandEntries(s), ...placeEntries(s)];
}

const RECENT_SHOWN = 5;
const RECENT_MIN = 3;

/**
 * What the palette shows before anything is typed: the spaces that need you, with what they ask, then what you
 * used last. Fewer than three recent items fill up with the spaces that were active last, so it is never blank.
 */
export function openingGroups(s: State): LocalGroup[] {
  const here = current(s);
  const needs = needsYouOf(s).map((w): PaletteEntry => {
    const cause = spaceNeed(w, needsContextOf(s));
    return { ...spaceEntry(s, w, here), sub: needSentence(s, w), subMono: false, at: undefined, mark: cause?.need === "crash" ? "failed" : "needs" };
  });
  const taken = new Set(needs.map((e) => e.key));
  const all = new Map(paletteEntries(s).map((e) => [e.key, e]));
  const used = s.ui.paletteRecent.flatMap((k) => (all.has(k) && !taken.has(k) ? [all.get(k)!] : [])).slice(0, RECENT_SHOWN);
  const usedKeys = new Set(used.map((e) => e.key));
  const fill = used.length >= RECENT_MIN
    ? []
    : [...s.worktrees]
        .filter((w) => !w.archived_at_ms && !taken.has(`wt:${w.id}`) && !usedKeys.has(`wt:${w.id}`))
        .sort((a, b) => (b.last_active_ms ?? 0) - (a.last_active_ms ?? 0))
        .slice(0, RECENT_MIN - used.length)
        .map((w) => spaceEntry(s, w, here));
  return [
    { id: "needs", label: "Needs you", entries: needs },
    { id: "recent", label: "Recent", entries: [...used, ...fill] },
  ].filter((g) => g.entries.length > 0);
}

/** The groups that the store answers at once, for one scope. */
export function localGroups(s: State, scope: Scope): LocalGroup[] {
  const commands: LocalGroup = { id: "commands", label: "Commands", entries: commandEntries(s), scope: "commands" };
  if (scope === "commands") return [commands];
  if (scope === "tags") return [{ id: "tags", label: "Tags", entries: tagEntries(s) }];
  if (scope !== "all") return [];
  const addons = builtins.flatMap((a) => a.searchSources ?? []).map((g) => ({ id: g.id, label: g.label, entries: g.entries(s) }));
  return [{ id: "spaces", label: "Spaces", entries: placeEntries(s) }, commands, ...addons];
}

/** A machine's closed spaces, the most recently used first; picking one opens it again. */
export function closedEntries(s: State, machine: string | null): PaletteEntry[] {
  return closedSpaces(s.worktrees.filter((w) => machineOf(w.id) === machine)).map((w) => ({
    key: `closed:${w.id}`,
    label: w.name,
    sub: w.branch ?? undefined,
    subMono: true,
    hint: [repoName(s, w.repo_id), w.branch, ...w.metadata.tags.map((t) => `#${t}`)].filter(Boolean).join(" "),
    lead: { kind: "space", id: w.id, name: w.name },
    at: w.last_active_ms ?? undefined,
    run: () => void openWorktree(w.id),
  }));
}

export function openPalette(start: true | PaletteStart = true): void {
  track("palette.opened");
  setUi({});
  setState({ paletteOpen: start });
}
