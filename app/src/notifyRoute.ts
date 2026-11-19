import type { Toast, ToastLevel } from "./store";
import type { AttentionItem, ConfigIssue, Id, UiState } from "./types";

/**
 * A place where news shows. One place per kind of news: quiet success on the status line, a space's failure on its
 * row, an app problem in a toast, a pane's state on its one bar, and what needs you in the Inbox, the Beacon, and the
 * desktop while you are away. The row, the pane bar, and the Inbox render from state; the others are deliveries.
 */
export type Channel = "status" | "row" | "toast" | "pane" | "desktop" | "chime";

export type NotifyKind =
  | "success"
  | "space_failure"
  | "failure"
  | "config_warning"
  | "daemon_reconnected"
  | "daemon_disconnected"
  | "crash"
  | "waiting"
  | "checkpoint";

export interface RouteContext {
  windowFocused: boolean;
  desktopEnabled: boolean;
  view: UiState["view"];
  activeWorktreeId: Id | null;
  focusedPaneId: Id | null;
}

export type Target = Pick<AttentionItem, "worktree_id" | "pane_id">;

/** The user already looks at the pane, or at the worktree when the event has no pane. */
export function looksAt(target: Target, ctx: RouteContext): boolean {
  const onWorktree = ctx.windowFocused && ctx.view === "worktree" && ctx.activeWorktreeId === target.worktree_id;
  return onWorktree && (target.pane_id == null || target.pane_id === ctx.focusedPaneId);
}

const desktop = (ctx: RouteContext): Channel[] => (!ctx.windowFocused && ctx.desktopEnabled ? ["desktop"] : []);

/** The channels for one event. The in-app indicators always render from state, so an empty list is valid. */
export function route(kind: NotifyKind, ctx: RouteContext, target?: Target): Channel[] {
  const looking = target ? looksAt(target, ctx) : false;
  switch (kind) {
    case "success":
    case "daemon_disconnected":
      return ["status"];
    case "space_failure":
      return ["row"];
    case "daemon_reconnected":
      return [];
    case "failure":
    case "config_warning":
      return ["toast"];
    case "crash":
      return ["pane", ...(looking ? [] : (["toast", ...desktop(ctx)] as Channel[]))];
    case "waiting":
      return looking ? [] : desktop(ctx);
    case "checkpoint":
      return ["chime", "pane", ...(looking ? [] : (["toast"] as Channel[])), ...desktop(ctx)];
  }
}

export type AttentionActionId = "logs" | "restart" | "open" | "resolve";

export interface AttentionToast {
  key: string;
  level: ToastLevel;
  title: string;
  detail: string;
  actions: AttentionActionId[];
}

export interface AttentionDelivery {
  channels: Channel[];
  /** A waiting item that the user already looks at counts as seen. */
  markSeen: boolean;
  toast: AttentionToast | null;
  desktop: { title: string; body: string } | null;
}

export interface AttentionNames {
  worktree: string | null;
  /** What started the item's pane, when anything did, and whether an addon can start it again. */
  source: { kind: string; id: string; label: string; restartable: boolean } | null;
}

export const attentionToastKey = (id: Id) => `attention:${id}`;

function exitDetail(message: string): string {
  const code = /code (-?\d+)/.exec(message)?.[1];
  return code ? `exit code ${code}` : message;
}

const inSpace = (text: string, worktree: string | null) => (worktree ? `${text} in ${worktree}` : text);

/** "claude asks for a review", "codex has a question": the agent, then the ask. */
export function askLine(item: Pick<AttentionItem, "kind" | "agent_kind">): string | null {
  const agent = item.agent_kind ?? "the agent";
  return item.kind === "checkpoint" ? `${agent} asks for a review` : item.kind === "waiting" ? `${agent} has a question` : null;
}

function toastFor(item: AttentionItem, names: AttentionNames): AttentionToast | null {
  const key = attentionToastKey(item.id);
  if (item.kind === "crash") {
    const actions: AttentionActionId[] = [...(item.pane_id ? (["logs"] as const) : []), ...(names.source?.restartable ? (["restart"] as const) : [])];
    return { key, level: "error", title: `${names.source?.label ?? "Action"} crashed`, detail: inSpace(exitDetail(item.message), names.worktree), actions };
  }
  if (item.kind === "checkpoint") return { key, level: "warning", title: inSpace(askLine(item)!, names.worktree), detail: item.message, actions: ["open", "resolve"] };
  return null;
}

export function attentionDelivery(item: AttentionItem, ctx: RouteContext, names: AttentionNames): AttentionDelivery {
  const channels = route(item.kind, ctx, item);
  return {
    channels,
    markSeen: item.kind === "waiting" && looksAt(item, ctx),
    toast: channels.includes("toast") ? toastFor(item, names) : null,
    desktop: channels.includes("desktop") ? notificationText(item, names.worktree) : null,
  };
}

/** A desktop notification: the space is the title, the line says what happened, then the agent's own words. */
export function notificationText(item: Pick<AttentionItem, "kind" | "message" | "agent_kind">, worktreeName: string | null): { title: string; body: string } {
  const ask = askLine(item);
  return { title: worktreeName ?? "Tomo", body: ask ? `${ask}\n${item.message}` : item.message };
}

/** The path of config.toml, from the daemon's data folder. */
export const configPath = (dataDir: string | null | undefined): string => (dataDir ? `${dataDir.replace(/\/$/, "")}/config.toml` : "config.toml");

/**
 * The prompt that hands a broken setting to an agent: the setting, what is wrong with its value, the file, and where
 * the settings are documented.
 */
export function configProblemPrompt(issue: Pick<ConfigIssue, "key" | "message">, path: string): string {
  return [
    `Tomo found a problem in its config file, ${path}.`,
    `The setting \`${issue.key}\` has a bad value: ${issue.message}`,
    "Fix this one setting in that file and keep the rest of the file as it is.",
    "The settings are documented in the config.toml section of docs/data-model.md in the Tomo repository.",
    "Tomo reloads the file by itself when you save it.",
  ].join("\n");
}

/** The toast for config errors: the first one in words, Open config, and Copy prompt as the fix. */
export function configProblemToast(errors: readonly Pick<ConfigIssue, "key" | "message">[], path: string, run: { open: () => void; copy: (prompt: string) => void }): Omit<Toast, "id" | "createdAt"> | null {
  const first = errors[0];
  if (!first) return null;
  const more = errors.length > 1 ? ` (${errors.length - 1} more)` : "";
  return {
    key: "config",
    level: "warning",
    title: "Config problem",
    detail: `${first.key}: ${first.message}${more}`,
    actions: [
      { label: "Open config", run: run.open },
      { label: "Copy prompt", run: () => run.copy(configProblemPrompt(first, path)) },
    ],
  };
}
