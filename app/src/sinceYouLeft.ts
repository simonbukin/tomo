import { crashText, dayLabel, needsMeItems, payloadString, timeLabel } from "./activityModel";
import type { Status } from "./glyphs";
import { KIND_LABEL, type ActivityEvent, type AgentPresence, type AttentionItem, type Id } from "./types";

/** What a click on a summary line does: go to a pane or a space, open an address, or show a section of Home. */
export type SinceTarget = { kind: "space"; worktreeId: Id; paneId: Id | null } | { kind: "url"; url: string } | { kind: "section"; id: string };

/** One line of the "since you left" summary. */
export interface SinceItem {
  /** Unique in the summary. */
  key: string;
  status: Status;
  text: string;
  detail?: string | null;
  worktreeId: Id | null;
  atMs: number;
  go: SinceTarget | null;
}

/** How the summary reads an activity kind: its status, and if it is a line of the summary at all. */
export type KindRule = (kind: string) => { status?: Status; since?: boolean };

export interface SinceInput {
  sinceMs: number;
  attention: readonly AttentionItem[];
  agents: readonly AgentPresence[];
  activity: readonly ActivityEvent[];
  rule: KindRule;
  /** Lines that addons give, such as a review that someone asked for. */
  extra: readonly SinceItem[];
}

export interface Summary {
  /** What needs you, or ended, now: it stays until you look, whenever it happened. */
  now: SinceItem[];
  /** What happened after `sinceMs`, the newest first. */
  since: SinceItem[];
}

/** With no mark yet, the summary looks back this far. */
export const FIRST_LOOK_BACK_MS = 12 * 3_600_000;

export const sinceStart = (seenMs: number | null, nowMs: number): number => seenMs ?? nowMs - FIRST_LOOK_BACK_MS;

/** A shorter absence, such as a look at another window, is not leaving. */
export const AWAY_MS = 60_000;

/**
 * The new mark when the view changes: now, when the person leaves Home, else none. A search or a scope inside Home
 * is not leaving. Before the first snapshot there is no mark: a save would write the default UI state over the saved one.
 */
export const markOnLeave = (before: string, after: string, loaded: boolean, nowMs: number): { homeSeenMs: number } | null =>
  loaded && before === "home" && after !== "home" ? { homeSeenMs: nowMs } : null;

/** The start of the summary when the window gets focus back: the moment it lost focus, if the person was away long enough. */
export const sinceOnReturn = (current: number, seenMs: number | null, nowMs: number): number => (seenMs !== null && nowMs - seenMs >= AWAY_MS ? seenMs : current);

const SEVERITY: Partial<Record<Status, number>> = { needs: 0, failed: 1, done: 2 };

const bySeverity = (a: SinceItem, b: SinceItem): number => (SEVERITY[a.status] ?? 3) - (SEVERITY[b.status] ?? 3) || b.atMs - a.atMs;

const agentName = (kind: AgentPresence["kind"] | null | undefined): string => (kind ? KIND_LABEL[kind] : "An agent");

function attentionItem(a: AttentionItem, agents: readonly AgentPresence[]): SinceItem {
  const go: SinceTarget | null = a.worktree_id ? { kind: "space", worktreeId: a.worktree_id, paneId: a.pane_id } : null;
  const base = { key: `attention:${a.id}`, worktreeId: a.worktree_id, atMs: a.created_at_ms, go };
  if (a.kind === "crash") return { ...base, status: "failed", text: crashText(a.message) };
  if (a.kind === "checkpoint") return { ...base, status: "needs", text: a.message };
  const kind = a.agent_kind ?? agents.find((g) => g.pane_id === a.pane_id)?.kind;
  return { ...base, status: "needs", text: `${agentName(kind)} needs you`, detail: a.message };
}

function agentItem(a: AgentPresence): SinceItem | null {
  const go: SinceTarget = { kind: "space", worktreeId: a.worktree_id, paneId: a.pane_id };
  const base = { key: `agent:${a.pane_id}`, worktreeId: a.worktree_id, atMs: a.updated_at_ms, go };
  if (a.state === "waiting") return { ...base, status: "needs", text: `${agentName(a.kind)} needs you` };
  if (a.state === "done") return { ...base, status: "done", text: `${agentName(a.kind)} finished` };
  if (a.state === "dead" && !a.seen) return { ...base, status: "failed", text: `${agentName(a.kind)} exited` };
  return null;
}

function eventTarget(e: ActivityEvent): SinceTarget | null {
  const url = payloadString(e, "url");
  if (url) return { kind: "url", url };
  return e.worktree_id ? { kind: "space", worktreeId: e.worktree_id, paneId: e.pane_id } : null;
}

function eventItem(e: ActivityEvent, status: Status): SinceItem {
  return {
    key: `event:${e.id}`,
    status,
    text: e.title,
    detail: e.detail,
    worktreeId: e.worktree_id,
    atMs: e.occurred_at_ms,
    go: eventTarget(e),
  };
}

/**
 * The summary on top of Home. `now` holds what needs a person and what ended without them: waiting agents, open
 * checkpoints, crashes, finished turns, and agents that died. `since` holds the events after the mark that a kind
 * rule or an addon calls news. An event whose attention item is in `now` shows once, in `now`.
 */
export function sinceYouLeft(input: SinceInput): Summary {
  const needs = needsMeItems([...input.attention], [...input.agents]);
  const waitingPanes = new Set(needs.map((a) => a.pane_id).filter(Boolean));
  const fromAttention = needs.map((a) => attentionItem(a, input.agents));
  const fromAgents = input.agents.filter((a) => !waitingPanes.has(a.pane_id)).flatMap((a) => agentItem(a) ?? []);
  const live = new Set(needs.map((a) => a.id));
  const events = input.activity
    .filter((e) => e.occurred_at_ms > input.sinceMs && !(e.attention_id && live.has(e.attention_id)))
    .flatMap((e) => {
      const rule = input.rule(e.kind);
      return rule.since ? [eventItem(e, rule.status ?? "idle")] : [];
    });
  const extra = input.extra.filter((x) => x.atMs > input.sinceMs);
  return {
    now: [...fromAttention, ...fromAgents].sort(bySeverity),
    since: [...events, ...extra].sort((a, b) => b.atMs - a.atMs),
  };
}

/** The mark as a person reads it: `14:02` today, `yesterday 18:10`, else `Mon 14 Sep 09:30`. */
export function sinceLabel(ms: number, nowMs: number): string {
  const day = dayLabel(ms, nowMs);
  return day === "today" ? timeLabel(ms) : `${day} ${timeLabel(ms)}`;
}

/** How long the person was away, as the head of the summary says it: `14m`, `2h 14m`, `3d`. Under a minute is `now`. */
export function awayFor(sinceMs: number, nowMs: number): string {
  const min = Math.floor(Math.max(0, nowMs - sinceMs) / 60_000);
  if (min < 1) return "now";
  if (min < 60) return `${min}m`;
  if (min < 24 * 60) return min % 60 === 0 ? `${min / 60}h` : `${Math.floor(min / 60)}h ${min % 60}m`;
  return `${Math.floor(min / (24 * 60))}d`;
}
