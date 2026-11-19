import type { AgentKind, AgentPresence, AttentionItem, MachineState, Pane } from "./types";

/**
 * What a pane's one bar says. A pane carries at most one bar, at its foot: the most urgent fact about the pane wins.
 * See docs/sleeping-agents.md and docs/state-and-recovery.md.
 */
export type PaneLife =
  | { readonly kind: "unreachable"; readonly machine: string; readonly state: MachineState | "removed" }
  | { readonly kind: "checkpoint"; readonly agent: string; readonly message: string; readonly at: number; readonly url: string | null; readonly itemId: string }
  | { readonly kind: "waking"; readonly agent: string }
  | { readonly kind: "asleep"; readonly agent: string }
  | { readonly kind: "crashed"; readonly at: number | null; readonly signal: number | null; readonly agent: AgentKind | null; readonly session: string | null }
  | { readonly kind: "exited"; readonly at: number | null; readonly code: number | null; readonly agent: AgentKind | null; readonly session: string | null }
  | { readonly kind: "restored" | "resumed"; readonly agent: string | null };

export type PaneLifeKind = PaneLife["kind"];

export interface PaneFacts {
  readonly pane: Pick<Pane, "live" | "exit_code" | "origin">;
  readonly agent: Pick<AgentPresence, "kind" | "state" | "sleep" | "updated_at_ms" | "session_ref"> | null;
  /** The machine the pane runs on and its line, or `null` on this Mac. */
  readonly machine: { readonly name: string; readonly state: MachineState | "removed" } | null;
  readonly checkpoint: { readonly id: string; readonly message: string; readonly created_at_ms: number; readonly url: string | null } | null;
  /** The restored or resumed note still shows: see `originNoteOn`. */
  readonly originNote: boolean;
  /** When this window first saw the pane's process gone. The daemon keeps no exit time for a plain pane. */
  readonly goneSince: number | null;
  /** The line to the daemon is lost: the window's bottom bar says it, and no pane offers an action. */
  readonly daemonLost: boolean;
}

/** An exit code above 128 is the shell's way to say that a signal ended the process: 137 is signal 9. */
export function signalOf(code: number | null | undefined): number | null {
  return code != null && code > 128 && code < 160 ? code - 128 : null;
}

export function paneLife(f: PaneFacts): PaneLife | null {
  const { pane, agent, machine } = f;
  const name = agent?.kind ?? null;
  if (f.daemonLost) return null;
  if (machine && machine.state !== "connected") return { kind: "unreachable", machine: machine.name, state: machine.state };
  if (f.checkpoint) return { kind: "checkpoint", agent: name ?? "the agent", message: f.checkpoint.message, at: f.checkpoint.created_at_ms, url: f.checkpoint.url, itemId: f.checkpoint.id };
  if (agent?.sleep === "waking") return { kind: "waking", agent: agent.kind };
  if (agent?.sleep === "asleep") return { kind: "asleep", agent: agent.kind };
  const signal = pane.live ? null : signalOf(pane.exit_code);
  const session = agent?.session_ref ?? null;
  if (agent?.state === "dead" || signal !== null) return { kind: "crashed", at: agent?.state === "dead" ? agent.updated_at_ms : f.goneSince, signal, agent: name, session };
  if (agent?.state === "exited") return { kind: "exited", at: agent.updated_at_ms, code: null, agent: name, session };
  if (!pane.live) return { kind: "exited", at: f.goneSince, code: pane.exit_code, agent: name, session };
  if (pane.origin !== "live" && f.originNote) return { kind: pane.origin, agent: name };
  return null;
}

export type BarTone = "neutral" | "back" | "wait" | "gone";

/** Neutral by default, blue for a line coming back, yellow when it waits on you, red when the line is gone. */
export const barTone = (life: PaneLife): BarTone =>
  life.kind === "unreachable" ? "gone" : life.kind === "checkpoint" ? "wait" : life.kind === "waking" || life.kind === "restored" || life.kind === "resumed" ? "back" : "neutral";

export interface PaneLook {
  /** The output dims: the pane is not the live thing it was. */
  readonly dim: boolean;
  /** Keys go nowhere: the line is gone, and nothing typed may get lost. */
  readonly inert: boolean;
}

export function paneLook(life: PaneLife | null, daemonLost: boolean): PaneLook {
  const kind = life?.kind;
  const lineGone = daemonLost || kind === "unreachable";
  return { dim: lineGone || kind === "asleep" || kind === "waking" || kind === "exited" || kind === "crashed", inert: lineGone };
}

/** "just now", "12m ago", "3h ago", "2d ago". */
export function agoLabel(at: number, now: number): string {
  const min = Math.floor(Math.max(0, now - at) / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${min}m ago`;
  if (min < 48 * 60) return `${Math.floor(min / 60)}h ago`;
  return `${Math.floor(min / (24 * 60))}d ago`;
}

/** The short age of a request: "40m", "3h". */
export const ageLabel = (at: number, now: number): string => agoLabel(at, now).replace(/ ago$/, "").replace("just now", "now");

/** The words of the bar: the state word, coloured, and the detail after it. */
export function barWords(life: PaneLife, now: number): { word: string; detail: string | null } {
  switch (life.kind) {
    case "unreachable":
      return { word: life.state === "removed" ? `${life.machine} was removed` : life.state === "needs_login" ? `${life.machine} needs a login` : life.state === "needs_update" ? `${life.machine} needs an update` : `${life.machine} is unreachable`, detail: null };
    case "checkpoint":
      return { word: `${life.agent} asks for a review`, detail: ageLabel(life.at, now) };
    case "waking":
      return { word: `Waking ${life.agent}`, detail: "same session" };
    case "asleep":
      return { word: "Asleep", detail: `press any key to wake ${life.agent}` };
    case "crashed":
      return { word: life.at === null ? "Crashed" : `Crashed ${agoLabel(life.at, now)}`, detail: life.signal === null ? null : `signal ${life.signal}` };
    case "exited":
      return { word: life.at === null ? "Exited" : `Exited ${agoLabel(life.at, now)}`, detail: null };
    case "resumed":
      return { word: "Resumed after a restart", detail: `${life.agent ?? "the agent"} picked up its session` };
    case "restored":
      return { word: "Restored", detail: "the old process was gone; a new shell in the same folder" };
  }
}

/** The restored or resumed bar leaves by itself after this long. */
export const ORIGIN_NOTE_MS = 10_000;

/**
 * When a pane came back, as far as this window can tell. The daemon restores its own panes as it starts, so a pane of
 * this Mac came back at the daemon's start time, and that time survives a reload of the window. A pane of another
 * machine came back when this window first saw it.
 */
export const originSince = (remote: boolean, daemonStartedAt: number | null, firstSeen: number | null): number | null =>
  remote ? firstSeen : (daemonStartedAt ?? firstSeen);

/** The restored or resumed note shows until it was read (a key or its ×) or `ORIGIN_NOTE_MS` after the pane came back. */
export const originNoteOn = (origin: Pane["origin"], seen: boolean, since: number | null, now: number): boolean =>
  origin !== "live" && !seen && since !== null && now < since + ORIGIN_NOTE_MS;

/** Adds the time this window first saw each pane that came back, and drops the panes that are gone. */
export function notedOrigins(prev: Readonly<Record<string, number>>, panes: readonly Pick<Pane, "id" | "origin">[], now: number): Record<string, number> {
  return Object.fromEntries(panes.filter((p) => p.origin !== "live").map((p) => [p.id, prev[p.id] ?? now]));
}

export type TabExtra = { readonly kind: "gone"; readonly title: string } | { readonly kind: "back"; readonly title: string } | { readonly kind: "awake" } | null;

/**
 * The mark a tab adds for its pane's life, over the agent's own mark: the red dot of an ended process, the blue dot
 * of a pane that came back after a restart, or the sun of an agent that is kept awake while it rests.
 */
export function tabExtra(
  pane: Pick<Pane, "live" | "exit_code" | "origin" | "keep_awake"> | undefined,
  agent: Pick<AgentPresence, "state" | "sleep" | "updated_at_ms" | "seen"> | undefined,
  originNote: boolean,
  now: number,
): TabExtra {
  if (!pane) return null;
  if (agent?.state === "exited" || agent?.state === "dead") return { kind: "gone", title: `${agent.state === "dead" ? "crashed" : "exited"} ${agoLabel(agent.updated_at_ms, now)}` };
  if (!pane.live) return { kind: "gone", title: pane.exit_code === null ? "exited" : `exited, code ${pane.exit_code}` };
  if (pane.origin !== "live" && originNote) return { kind: "back", title: pane.origin === "resumed" ? "resumed after a restart" : "restored after a restart" };
  const resting = agent && !agent.sleep && (agent.state === "idle" || (agent.state === "done" && agent.seen));
  return pane.keep_awake && resting ? { kind: "awake" } : null;
}


/**
 * The review request a pane shows: the newest open checkpoint of its agent. A request that names no pane goes to the
 * pane on screen in its space, `holdsLoose`.
 */
export function checkpointFor<T extends Pick<AttentionItem, "kind" | "pane_id" | "worktree_id" | "resolved_at_ms" | "created_at_ms">>(items: readonly T[], paneId: string, worktreeId: string, holdsLoose: boolean): T | null {
  const mine = items.filter((a) => a.kind === "checkpoint" && a.resolved_at_ms == null && (a.pane_id === paneId || (holdsLoose && a.pane_id == null && a.worktree_id === worktreeId)));
  return mine.reduce<T | null>((newest, a) => (!newest || a.created_at_ms > newest.created_at_ms ? a : newest), null);
}

export interface PaneBarAction {
  readonly label: string;
  readonly run: () => void;
  /** The main action: filled, and always the rightmost. */
  readonly primary?: boolean;
  readonly disabled?: boolean;
}

/** Puts the main action last and keeps two at most. */
export const orderedActions = (actions: readonly PaneBarAction[]): PaneBarAction[] => [...actions.filter((a) => !a.primary), ...actions.filter((a) => a.primary)].slice(-2);
