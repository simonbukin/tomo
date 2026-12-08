import { useRef, useSyncExternalStore } from "react";
import { rpc } from "./api";
import { needsMeItems } from "./activityModel";
import { defaultUi } from "./uiState";
import { record, uiEvents } from "./insights";
import { markOnLeave } from "./sinceYouLeft";
import type { Diagnostic, DiagnosticLevel,
  ActivityEvent,
  AgentPresence,
  AttentionItem,
  Config,
  ThemeFile,
  Id,
  Machine,
  Pane,
  Repo,
  Status,
  SystemStats,
  Tab,
  UiState,
  Worktree,
  WorktreePrefill,
  WorktreeResources,
} from "./types";
import type { MenuAnchor, MenuItem } from "./components/ui";
import type { QueryContext } from "./homeQuery";
import { turnStarts } from "./turnStarts";
import type { SettingsSection } from "./settingsModel";

export interface State {
  connected: boolean;
  loaded: boolean;
  config: Config | null;
  themes: ThemeFile[];
  repos: Repo[];
  worktrees: Worktree[];
  tabs: Record<Id, Tab[]>;
  panes: Record<Id, Pane>;
  agents: Record<Id, AgentPresence>;
  /** When the current turn of each working agent started, by pane id. `setState` keeps it in step with `agents`. */
  turnStarts: Record<Id, number>;
  attention: AttentionItem[];
  resources: Record<Id, WorktreeResources>;
  machines: Machine[];
  activity: ActivityEvent[];
  ui: UiState;
  focusRequest: { worktree_id: Id; tab_id: Id; pane_id: Id; nonce: number } | null;
  /** One short confirmation in the bottom strip. A new one replaces it. */
  statusMessage: { text: string; nonce: number } | null;
  toasts: Toast[];
  toastSeq: number;
  /** Client-side and daemon diagnostics, oldest first. */
  diagnostics: Diagnostic[];
  daemonHealth: DaemonHealth;
  /** The daemon status from the last `subscribe`. */
  daemonStatus: Status | null;
  /** The last `system_stats` sample. */
  system: SystemStats | null;
  /** `files` opens the palette at the file list of the worktree on screen; `closedOn` at a machine's closed spaces. */
  paletteOpen: boolean | PaletteStart;
  shortcutsOpen: boolean;
  dialog: Dialog | null;
  connectionNonce: number;
  menu: { anchor: MenuAnchor; items: MenuItem[]; nonce: number } | null;
  selection: Set<Id>;
  selectionAnchor: Id | null;
  /** Panes whose restored or resumed note was read, so the bar and the tab dot are gone. */
  originSeen: Record<Id, true>;
  /** When this window first saw each pane that came back after a restart. */
  originFirstSeen: Record<Id, number>;
  /** Panes whose process starts again in their place, so a second press of Resume or Restart waits for the first. */
  replacing: Record<Id, true>;
  healthChecked: boolean;
  rowErrors: Record<Id, RowError>;
  /** Spaces whose daemon is working out a new name (`worktree_naming`). */
  naming: Record<Id, true>;
  /** The Settings section to open next, set by a command that opens Settings at one section. */
  settingsAt?: SettingsSection;
  /** How the next Start in screen opens: at one repo's branch name, or on a machine. Set by the command that opens it. */
  startAt?: StartAt;
}

/** A failed action of one space, shown on its row. `retry` runs the action again. */
export type RowError = { op: string; message: string; retry?: () => void };

/** How a Start in screen opens: in branch mode for one repo, and the machine a plain terminal goes to. */
export type StartAt = { repoId?: Id; machine?: string | null };

export type PaletteStart = "files" | { closedOn: string | null };

export type Dialog =
  | { kind: "add-repo" }
  | ({ kind: "create-worktree" } & WorktreePrefill)
  | { kind: "import-session"; machine?: string | null }
  | { kind: "confirm"; title: string; body: string; confirmLabel: string; destructive?: boolean; check?: string; onConfirm: (checked: boolean) => void }
  | { kind: "prompt"; title: string; initial: string; placeholder?: string; onSubmit: (value: string) => void }
  | { kind: "space-icon"; worktreeId: string }
  | { kind: "integrations" }
  | { kind: "config-check" }
  | { kind: "hook-log" }
  | { kind: "diagnostics" };

export { defaultHome } from "./uiState";

let state: State = {
  connected: false,
  loaded: false,
  config: null,
  themes: [],
  repos: [],
  worktrees: [],
  tabs: {},
  panes: {},
  agents: {},
  turnStarts: {},
  attention: [],
  resources: {},
  machines: [],
  activity: [],
  ui: defaultUi,
  focusRequest: null,
  statusMessage: null,
  toasts: [],
  toastSeq: 0,
  diagnostics: [],
  daemonHealth: "reconnecting",
  daemonStatus: null,
  system: null,
  paletteOpen: false,
  shortcutsOpen: false,
  dialog: null,
  connectionNonce: 0,
  menu: null,
  selection: new Set(),
  selectionAnchor: null,
  originSeen: {},
  originFirstSeen: {},
  replacing: {},
  healthChecked: false,
  rowErrors: {},
  naming: {},
};

const listeners = new Set<() => void>();

export function getState(): State {
  return state;
}

export function setState(patch: Partial<State> | ((s: State) => Partial<State>)): void {
  const next = typeof patch === "function" ? patch(state) : patch;
  const merged = { ...state, ...next };
  state = merged.agents === state.agents ? merged : { ...merged, turnStarts: turnStarts(state.turnStarts, merged.agents) };
  listeners.forEach((l) => l());
}

/** Calls `listener` after each change of the state, before React draws it. */
export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function shallowEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
  if (a && b && typeof a === "object" && typeof b === "object") {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    return ka.length === kb.length && ka.every((k) => Object.is((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
  }
  return false;
}

export function useStore<T>(selector: (s: State) => T): T {
  const cache = useRef<{ state: State; selector: (s: State) => T; value: T } | null>(null);
  const read = () => {
    const c = cache.current;
    if (c && c.state === state && c.selector === selector) return c.value;
    const next = selector(state);
    const value = c && shallowEqual(c.value, next) ? c.value : next;
    cache.current = { state, selector, value };
    return value;
  };
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    read,
  );
}

let uiSaveTimer: number | undefined;
export function setUi(patch: Partial<UiState>): void {
  const before = state.ui;
  const mark = markOnLeave(before.view, patch.view ?? before.view, state.loaded, Date.now());
  setState((s) => ({ ui: { ...s.ui, ...patch, ...mark } }));
  record(uiEvents(before, state.ui, Date.now()));
  window.clearTimeout(uiSaveTimer);
  uiSaveTimer = window.setTimeout(() => {
    rpc("ui_state_set", { state: state.ui }).catch(failQuietly("ui_state_set"));
  }, 300);
}

export function paneIds(node: import("./types").LayoutNode): Id[] {
  return node.type === "leaf" ? [node.pane_id] : [...paneIds(node.first), ...paneIds(node.second)];
}

export function activeTab(s: State, worktreeId: Id | null): Tab | null {
  if (!worktreeId) return null;
  const tabs = s.tabs[worktreeId] ?? [];
  return tabs.find((t) => t.is_active) ?? tabs[0] ?? null;
}

export function needsMe(s: State): AttentionItem[] {
  return needsMeItems(s.attention, Object.values(s.agents));
}

export const unviewedAttention = needsMe;

export function queryContext(s: Pick<State, "repos" | "agents" | "attention">): QueryContext {
  return { repos: s.repos, agents: Object.values(s.agents), attention: s.attention };
}


export function agentsOf(s: State, worktreeId: Id): AgentPresence[] {
  return Object.values(s.agents).filter((a) => a.worktree_id === worktreeId && a.state !== "exited");
}

export function repoName(s: State, repoId: Id): string {
  return s.repos.find((r) => r.id === repoId)?.name ?? "?";
}

/** Shows a failure on the worktree's own row. `null` clears it. */
export function setRowError(worktreeId: Id, error: RowError | null): void {
  setState((s) => {
    const { [worktreeId]: _, ...rest } = s.rowErrors;
    return { rowErrors: error ? { ...rest, [worktreeId]: error } : rest };
  });
}

export type ToastLevel = "info" | "warning" | "error";

export interface ToastAction {
  label: string;
  run: () => void;
}

export interface Toast {
  id: number;
  level: ToastLevel;
  title: string;
  detail?: string;
  actions?: ToastAction[];
  /** A toast with the same key replaces the older one instead of stacking. */
  key?: string;
  /** Stays until the user or its owner dismisses it. */
  sticky?: boolean;
  createdAt: number;
}

/** The toasts the store keeps. The dock shows the newest three and counts the rest. */
export const MAX_TOASTS = 12;

export type DaemonHealth = "healthy" | "reconnecting" | "disconnected";

export const DIAGNOSTICS_KEPT = 200;

/** A small confirmation of something the user just did. Never for failures or warnings. */
export function showStatus(text: string): void {
  setState((s) => ({ statusMessage: { text, nonce: (s.statusMessage?.nonce ?? 0) + 1 } }));
}

/** An exceptional event worth noticing now. Dismissing it never resolves the underlying issue. */
export function toast(t: Omit<Toast, "id" | "createdAt">): void {
  setState((s) => {
    const id = s.toastSeq + 1;
    const kept = t.key ? s.toasts.filter((x) => x.key !== t.key) : s.toasts;
    return { toastSeq: id, toasts: [...kept, { ...t, id, createdAt: Date.now() }].slice(-MAX_TOASTS) };
  });
}

export function dismissToast(id: number): void {
  setState((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
}

export function dismissToastKey(key: string): void {
  if (state.toasts.some((t) => t.key === key)) setState((s) => ({ toasts: s.toasts.filter((t) => t.key !== key) }));
}

export const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** A catch handler that shows a failed explicit operation as an error toast. */
export const failToast =
  (title: string) =>
  (e: unknown): void =>
    toast({ level: "error", title, detail: errorText(e) });

export const failQuietly =
  (source: string) =>
  (e: unknown): void =>
    recordDiagnostic("warning", source, errorText(e));

/** Something Tomo itself did or noticed on the client side, such as a reconnect. A repeat of the newest entry is dropped. */
export function recordDiagnostic(level: DiagnosticLevel, source: string, message: string): void {
  const last = state.diagnostics[state.diagnostics.length - 1];
  if (last && last.level === level && last.source === source && last.message === message) return;
  setState((s) => ({ diagnostics: [...s.diagnostics, { at_ms: Date.now(), level, source, message }].slice(-DIAGNOSTICS_KEPT) }));
}

export function formatBytes(b: number): string {
  const GB = 1024 ** 3;
  const MB = 1024 ** 2;
  if (b >= GB) return `${(b / GB).toFixed(1)} GB`;
  if (b >= MB) return `${Math.round(b / MB)} MB`;
  return `${Math.round(b / 1024)} KB`;
}

export function visibleRepos(s: State): Repo[] {
  return s.repos.filter((r) => s.ui.showHiddenRepos || !s.ui.hiddenRepos.includes(r.id));
}

export function setSelection(ids: Iterable<Id>, anchor: Id | null = null): void {
  setState({ selection: new Set(ids), selectionAnchor: anchor });
}

export function clearSelection(): void {
  if (state.selection.size || state.selectionAnchor) setState({ selection: new Set(), selectionAnchor: null });
}
