import { actionRunResultSchema } from "../../schemas";
import { focusPane } from "../../actions";
import { openFile } from "../../editor/editor";
import { sinceText } from "../../tabModel";
import { rpc, rpcParsed } from "../../api";
import type { SlotKind } from "../../ActionSlot";
import type { MenuItem } from "../../components/ui";
import type { ActionDef } from "../../generated";
import { describeBinding } from "../../keys";
import type { PaletteEntry } from "../../paletteModel";
import { getState, setRowError, toast, type State } from "../../store";
import type { Id, Worktree } from "../../types";
import { sourceMenu } from "../index";
import type { BoundCommand } from "../types";
import { actionSet } from "./state";

/** `PaneSource.kind` of a pane that an Action started. */
export const SOURCE_KIND = "action";

const sep: MenuItem = { separator: true };

const done = (worktreeId: Id) => () => setRowError(worktreeId, null);

const failed = (worktreeId: Id, op: string) => (e: unknown) => {
  const message = (e as Error).message;
  setRowError(worktreeId, { op, message });
  toast({ level: "error", title: `${op} failed`, detail: message });
};

export function runWorktreeAction(worktreeId: Id, actionId: string): Promise<void> {
  return rpcParsed("action_run", actionRunResultSchema, { worktree_id: worktreeId, action_id: actionId }).then(done(worktreeId), failed(worktreeId, actionId));
}

export function stopWorktreeAction(worktreeId: Id, actionId: string): void {
  rpc("action_stop", { worktree_id: worktreeId, action_id: actionId }).then(done(worktreeId), failed(worktreeId, `stop ${actionId}`));
}

export function restartWorktreeAction(worktreeId: Id, actionId: string): void {
  rpcParsed("action_restart", actionRunResultSchema, { worktree_id: worktreeId, action_id: actionId }).then(done(worktreeId), failed(worktreeId, `restart ${actionId}`));
}

const actionsOf = (worktreeId: Id): ActionDef[] => actionSet(worktreeId)?.actions ?? [];

export function runningActionIds(s: State, worktreeId: Id): string[] {
  return Object.values(s.panes)
    .flatMap((p) => (p.worktree_id === worktreeId && p.source?.kind === SOURCE_KIND && p.live && p.exit_code == null ? [p.source.id] : []))
    .sort();
}

export function runningActionItems(worktreeId: Id, actionId: string, s: State = getState()): MenuItem[] {
  const { first, last } = sourceMenu(worktreeId, { kind: SOURCE_KIND, id: actionId }, s);
  return [
    ...first,
    { label: "Show output", run: () => runWorktreeAction(worktreeId, actionId) },
    { label: "Restart", run: () => restartWorktreeAction(worktreeId, actionId) },
    { label: "Stop", danger: true, run: () => stopWorktreeAction(worktreeId, actionId) },
    ...(last.length ? [sep, ...last] : []),
  ];
}

/** The menu of an Action that runs in a pane it did not start: only showing that pane. */
export const adoptedActionItems = (worktreeId: Id, actionId: string): MenuItem[] => [{ label: "Show its tab", run: () => runWorktreeAction(worktreeId, actionId) }];

/** The open crash of an Action: its exit code when the daemon gave one, when it happened, and the pane it left. */
export interface ActionCrash {
  code: string | null;
  atMs: number;
  paneId: Id | null;
}

const EXIT_CODE = / exited with code (-?\d+)$/;

/** The open crash of each Action in a worktree, by action id. */
export function actionCrashes(s: State, worktreeId: Id): Record<string, ActionCrash> {
  return Object.fromEntries(
    s.attention.flatMap((a) => {
      const source = a.pane_id ? s.panes[a.pane_id]?.source : null;
      if (a.worktree_id !== worktreeId || a.kind !== "crash" || source?.kind !== SOURCE_KIND || a.resolved_at_ms != null) return [];
      return [[source.id, { code: EXIT_CODE.exec(a.message)?.[1] ?? null, atMs: a.created_at_ms, paneId: a.pane_id }]];
    }),
  );
}

/** `Test exited 1, 2m ago`: what happened, first. */
export const crashHeadline = (label: string, crash: ActionCrash, now: number): string => `${label} ${crash.code === null ? "stopped" : `exited ${crash.code}`}, ${sinceText(crash.atMs, now)}`;

/** The `.tomo.toml` that a set came from: the worktree's own, or the repository's, which the main worktree holds. */
export interface ConfigFile {
  worktreeId: Id;
  path: string;
  fromRepo: boolean;
}

const CONFIG_FILE = ".tomo.toml";

/** Opening the worktree's own file for a set that came from the repository would make an empty file that hides the repository's. */
export function configFile(worktreeId: Id, fromRepo: boolean, s: Pick<State, "worktrees" | "repos">): ConfigFile {
  const own = { worktreeId, path: CONFIG_FILE, fromRepo: false };
  const w = s.worktrees.find((x) => x.id === worktreeId);
  if (!fromRepo || !w) return own;
  const main = s.worktrees.find((x) => x.repo_id === w.repo_id && x.is_main && x.exists);
  if (main) return { worktreeId: main.id, path: CONFIG_FILE, fromRepo: true };
  const repo = s.repos.find((r) => r.id === w.repo_id);
  return repo ? { worktreeId, path: `${repo.path.replace(/\/+$/, "")}/${CONFIG_FILE}`, fromRepo: true } : own;
}

function editConfig(worktreeId: Id): MenuItem {
  const file = configFile(worktreeId, actionSet(worktreeId)?.from_repo ?? false, getState());
  return { label: "Edit in tomo.toml", hint: file.fromRepo ? "repository" : undefined, run: () => void openFile(file.worktreeId, file.path) };
}

/** The menu of an Action that stopped with an error. It leads with what happened. */
export function failedActionItems(worktreeId: Id, action: Pick<ActionDef, "id" | "label">, crash: ActionCrash, now: number): MenuItem[] {
  return [
    { label: crashHeadline(action.label, crash, now), danger: true, disabled: true },
    sep,
    { label: "Show output", disabled: !crash.paneId, run: () => crash.paneId && focusPane(crash.paneId) },
    { label: "Run again", run: () => restartWorktreeAction(worktreeId, action.id) },
    editConfig(worktreeId),
  ];
}

/** The menu of an Action that does not run. */
export const idleActionItems = (worktreeId: Id, actionId: string): MenuItem[] => [{ label: "Run", run: () => runWorktreeAction(worktreeId, actionId) }, editConfig(worktreeId)];

/** The topbar Actions as menu items, for the overflow menu when the head folds the buttons away. */
export function foldedActionItems(w: Worktree, s: State): MenuItem[] {
  const running = runningActionIds(s, w.id);
  return actionsOf(w.id)
    .filter((a) => a.show === "topbar")
    .map((a) => {
      const shortcut = a.shortcut ? describeBinding(a.shortcut) : undefined;
      return running.includes(a.id) ? { label: a.label, shortcut, submenu: runningActionItems(w.id, a.id, s) } : { label: a.label, shortcut, run: () => runWorktreeAction(w.id, a.id) };
    });
}

/** Menu actions, and every running action, for the top of the overflow menu. */
export function worktreeItems(w: Worktree, s: State): MenuItem[] {
  const running = runningActionIds(s, w.id);
  return actionsOf(w.id)
    .filter((a) => a.show === "menu" || running.includes(a.id))
    .map((a) => {
      const shortcut = a.shortcut ? describeBinding(a.shortcut) : undefined;
      return running.includes(a.id) ? { label: a.label, shortcut, submenu: runningActionItems(w.id, a.id, s) } : { label: a.label, shortcut, run: () => runWorktreeAction(w.id, a.id) };
    });
}

export function paletteEntries(s: State, w: Worktree, context: boolean): PaletteEntry[] {
  const running = runningActionIds(s, w.id);
  return actionsOf(w.id).flatMap((a): PaletteEntry[] => {
    const key = `action:${w.id}:${a.id}`;
    const hint = [w.name, a.shortcut ? describeBinding(a.shortcut) : null].filter(Boolean).join(" · ");
    if (!running.includes(a.id)) return [{ key, label: `start ${a.label}`, hint, context, run: () => runWorktreeAction(w.id, a.id) }];
    return [
      { key: `${key}:logs`, label: `focus ${a.label} logs`, hint, context, run: () => runWorktreeAction(w.id, a.id) },
      { key: `${key}:restart`, label: `restart ${a.label}`, hint, context, run: () => restartWorktreeAction(w.id, a.id) },
      { key: `${key}:stop`, label: `stop ${a.label}`, hint, context, run: () => stopWorktreeAction(w.id, a.id) },
    ];
  });
}

/** An Action `shortcut` works while its worktree is open. */
export function shortcuts(s: State): BoundCommand[] {
  const worktreeId = s.ui.view === "worktree" ? s.ui.activeWorktreeId : null;
  if (!worktreeId) return [];
  return actionsOf(worktreeId).flatMap((a) => (a.shortcut ? [{ id: `action:${a.id}`, label: `run ${a.label}`, group: "Worktrees" as const, binding: a.shortcut, run: () => runWorktreeAction(worktreeId, a.id) }] : []));
}

export type ButtonState = { slot: SlotKind; tip: string };

/** The slot and the tooltip of one Action button. */
export function buttonState(a: Pick<ActionDef, "label" | "command" | "mode">, run: { live: boolean; adopted: boolean; starting: boolean; crash: ActionCrash | undefined }, now: number): ButtonState {
  if (run.adopted) return { slot: "running", tip: `${a.label}, running in another tab` };
  if (run.live) return { slot: "running", tip: `${a.label}, running in a tab. Right-click for more.` };
  if (run.starting) return { slot: "starting", tip: `${a.label}, starting` };
  if (run.crash) return { slot: "failed", tip: `${crashHeadline(a.label, run.crash, now)}. Right-click for more.` };
  if (a.mode === "external") return { slot: "outside", tip: `${a.label}, opens outside Tomo` };
  return { slot: "tab", tip: `${a.label}, runs ${a.command} in a tab` };
}
