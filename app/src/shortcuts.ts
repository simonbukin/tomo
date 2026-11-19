import type { Action, CommandGroup } from "./actions";
import { describeBinding } from "./keys";
import { useStore } from "./store";

export const GROUP_ORDER: CommandGroup[] = ["Navigation", "Spaces", "Worktrees", "Tabs", "Panes", "Agents", "Editor", "General"];

/** Keys that the app handles outside `[keybindings]`: window zoom in `zoomKey`, and `?` in the shell key handler. */
export const FIXED_BINDINGS: Record<string, string> = { zoom_in: "mod+=", zoom_out: "mod+-", zoom_reset: "mod+0", keyboard_shortcuts: "?" };

export function effectiveBindings(config: Record<string, string>): Record<string, string> {
  return { ...FIXED_BINDINGS, ...config };
}

export function chordFor(id: string, bindings: Record<string, string>): string | undefined {
  const text = bindings[id];
  return text ? describeBinding(text) : undefined;
}

/** Returns a lookup from command id to its key chord, from the live config. */
export function useShortcuts(): (id: string) => string | undefined {
  const config = useStore((s) => s.config?.keybindings);
  return (id) => chordFor(id, effectiveBindings(config ?? {}));
}

/** The groups of the shortcut sheet, in its order: where you go, what you make, tabs, the layout, the editor. */
export type SheetGroup = "Go" | "Make" | "Tabs" | "Layout" | "Editor" | "More";

export const SHEET_ORDER: readonly SheetGroup[] = ["Go", "Make", "Tabs", "Layout", "Editor", "More"];

const SHEET_OF_GROUP: Record<CommandGroup, SheetGroup> = { Navigation: "Go", Spaces: "Make", Worktrees: "Make", Agents: "Make", Tabs: "Tabs", Panes: "Tabs", Editor: "Editor", General: "More" };

const SHEET_OF_ID: Record<string, SheetGroup> = {
  palette: "Go",
  keyboard_shortcuts: "Go",
  open_file: "Go",
  settings: "Go",
  next_tab: "Go",
  prev_tab: "Go",
  new_tab: "Make",
  reopen_tab: "Make",
  toggle_left_sidebar: "Layout",
  toggle_right_sidebar: "Layout",
  zoom_in: "Layout",
  zoom_out: "Layout",
  zoom_reset: "Layout",
};

/** The short names of the sheet, where a command's own label says more than a key needs. */
const SHEET_LABEL: Record<string, string> = {
  toggle_left_sidebar: "Sidebar",
  toggle_right_sidebar: "Right panel",
  next_needs_you: "Next that needs you",
  create_worktree: "New worktree",
  new_space: "New space",
};

export const sheetGroupOf = (id: string, group: CommandGroup | undefined): SheetGroup => SHEET_OF_ID[id] ?? (id.startsWith("layout_") ? "Layout" : SHEET_OF_GROUP[group ?? "General"]);

export interface ShortcutRow {
  id: string;
  label: string;
  group: SheetGroup;
  binding: string;
  chord: string;
}

export function shortcutRows(commands: Pick<Action, "id" | "label" | "group">[], bindings: Record<string, string>): ShortcutRow[] {
  return commands
    .filter((c) => bindings[c.id])
    .map((c) => ({ id: c.id, label: SHEET_LABEL[c.id] ?? c.label.replace(/(\.\.\.|…)$/, ""), group: sheetGroupOf(c.id, c.group), binding: bindings[c.id], chord: describeBinding(bindings[c.id]) }));
}

export function filterShortcuts(rows: ShortcutRow[], query: string): ShortcutRow[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter((r) => {
    const text = `${r.label} ${r.id} ${r.group} ${r.binding} ${r.chord}`.toLowerCase();
    return words.every((w) => text.includes(w));
  });
}

export function groupShortcuts(rows: ShortcutRow[]): { group: SheetGroup; rows: ShortcutRow[] }[] {
  return SHEET_ORDER.map((group) => ({ group, rows: rows.filter((r) => r.group === group) })).filter((g) => g.rows.length > 0);
}

/** True for a bare `?` outside a terminal and outside anything that takes text. */
export function opensShortcutHelp(e: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey" | "target">): boolean {
  if (e.key !== "?" || e.metaKey || e.ctrlKey || e.altKey) return false;
  const target = e.target instanceof HTMLElement ? e.target : null;
  if (!target) return true;
  return !target.isContentEditable && !target.closest(".xterm, input, textarea, select, [contenteditable='true']");
}
