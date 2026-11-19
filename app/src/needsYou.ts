import { needsMeItem } from "./activityModel";
import { effectiveState } from "./glyphs";
import { agentsOf } from "./homeQuery";
import { isOpenSpace } from "./spaces";
import type { State } from "./store";
import type { Mark } from "./glyphs";
import type { AgentKind, AgentPresence, AttentionItem, Id, Worktree } from "./types";

/** Why a space needs the person, most urgent first: an agent waits, something crashed, a checkpoint waits for review. */
export type Need = "waiting" | "crash" | "review";

const RANK: Record<Need, number> = { waiting: 0, crash: 1, review: 2 };

export interface NeedsContext {
  agents: readonly AgentPresence[];
  attention: readonly AttentionItem[];
  /** The space on screen. It counts as open while its first tab starts. */
  activeId?: Id | null;
}

interface Cause {
  need: Need;
  since: number;
  /** The agent that asks or that stopped, when Tomo knows it. */
  who: AgentKind | null;
}

/**
 * When the agent started to wait: the newest open `waiting` item of its pane, also after the person viewed it. Each
 * report of the agent moves `updated_at_ms`, so a rank by that time would make the list jump.
 */
const waitingSince = (a: AgentPresence, attention: readonly AttentionItem[]): number =>
  Math.max(0, ...attention.filter((i) => i.kind === "waiting" && i.pane_id === a.pane_id && !i.resolved_at_ms).map((i) => i.created_at_ms)) || a.updated_at_ms;

const unseenDead = (a: AgentPresence): boolean => effectiveState(a) === "dead" && !a.seen;

const agentCauses = (attention: readonly AttentionItem[], open: boolean) => (a: AgentPresence): Cause[] => [
  ...(a.state === "waiting" ? [{ need: "waiting" as const, since: waitingSince(a, attention), who: a.kind }] : []),
  ...(a.subagents ?? []).filter((s) => s.state === "waiting").map((s) => ({ need: "waiting" as const, since: s.updated_at_ms, who: a.kind })),
  ...(open && unseenDead(a) ? [{ need: "crash" as const, since: a.updated_at_ms, who: a.kind }] : []),
];

const unread = (a: AttentionItem): boolean => a.resolved_at_ms == null && a.viewed_at_ms == null;

/** A waiting item counts while its agent waits now. A crash or a checkpoint counts only unread, and only in an open space. */
const itemCause = (agents: readonly AgentPresence[], open: boolean) => (a: AttentionItem): Cause[] => {
  const who = a.agent_kind ?? agents.find((g) => g.pane_id === a.pane_id)?.kind ?? null;
  if (a.kind === "waiting") return needsMeItem(a, [...agents]) ? [{ need: "waiting", since: a.created_at_ms, who }] : [];
  if (!open || !unread(a)) return [];
  if (a.kind === "crash") return [{ need: "crash", since: a.created_at_ms, who }];
  if (a.kind === "checkpoint") return [{ need: "review", since: a.created_at_ms, who }];
  return [];
};

const byUrgency = (a: Cause, b: Cause): number => RANK[a.need] - RANK[b.need] || a.since - b.since;

/**
 * The most urgent reason that a space needs the person, or null. An agent that waits now always counts. Anything
 * else counts only in an open space, so a space that the person closed and left does not stay in the list.
 * An archived space needs nobody.
 */
export function spaceNeed(w: Worktree, ctx: NeedsContext): Cause | null {
  if (w.archived_at_ms) return null;
  const open = isOpenSpace(w, ctx.activeId ?? null);
  const causes = [
    ...agentsOf([...ctx.agents], w.id).flatMap(agentCauses(ctx.attention, open)),
    ...ctx.attention.filter((a) => a.worktree_id === w.id).flatMap(itemCause(ctx.agents, open)),
  ];
  return [...causes].sort(byUrgency)[0] ?? null;
}

const NEED_MARK: Record<Need, Mark> = { waiting: "needs", review: "needs", crash: "failed" };

const NEED_WORDS: Record<Need, string> = { waiting: "has a question", review: "asks for a review", crash: "exited" };

/** Why an Inbox row is there, as its glyph and the sentence of its tooltip: `claude asks for a review`. */
export function needReason(w: Worktree, ctx: NeedsContext): { mark: Mark; text: string } | null {
  const cause = spaceNeed(w, ctx);
  if (!cause) return null;
  const who = cause.who ?? (cause.need === "review" ? "Tomo" : "An agent");
  return { mark: NEED_MARK[cause.need], text: `${who} ${NEED_WORDS[cause.need]}` };
}

/**
 * The spaces that need the person, on any machine, most urgent first. In one kind of need the space that waits the
 * longest comes first, so a new need goes to the end of its kind and the list does not jump under the pointer.
 */
export function needsYou(worktrees: readonly Worktree[], ctx: NeedsContext): Worktree[] {
  return worktrees
    .flatMap((w) => {
      const cause = spaceNeed(w, ctx);
      return cause ? [{ w, cause }] : [];
    })
    .sort((a, b) => byUrgency(a.cause, b.cause) || a.w.name.localeCompare(b.w.name))
    .map(({ w }) => w);
}

export const needsContextOf = (s: Pick<State, "agents" | "attention" | "ui">): NeedsContext => ({
  agents: Object.values(s.agents),
  attention: s.attention,
  activeId: s.ui.view === "worktree" ? s.ui.activeWorktreeId : null,
});

/** The needs-you list of the store. The sidebar, the rail, the dock badge, and the next-needs-you key all read this. */
export const needsYouOf = (s: Pick<State, "worktrees" | "agents" | "attention" | "ui">): Worktree[] => needsYou(s.worktrees, needsContextOf(s));

/** A dismiss can clear a space only when no agent in it waits now: a wait ends when the person answers the agent. */
export const dismissible = (w: Worktree, ctx: NeedsContext): boolean => {
  const need = spaceNeed(w, ctx);
  return need !== null && need.need !== "waiting";
};

/** What a dismiss of a space asks the daemon to do. None of it stops a process. */
export interface Dismissal {
  /** Checkpoints to resolve. */
  resolve: Id[];
  /** Crash items to mark as viewed. */
  view: Id[];
  /** Panes of dead agents to mark as seen. */
  seen: Id[];
}

export function dismissal(worktreeIds: readonly Id[], ctx: Pick<NeedsContext, "agents" | "attention">): Dismissal {
  const own = ctx.attention.filter((a) => worktreeIds.includes(a.worktree_id) && a.resolved_at_ms == null);
  return {
    resolve: own.filter((a) => a.kind === "checkpoint").map((a) => a.id),
    view: own.filter((a) => a.kind === "crash" && a.viewed_at_ms == null).map((a) => a.id),
    seen: ctx.agents.filter((a) => worktreeIds.includes(a.worktree_id) && unseenDead(a)).map((a) => a.pane_id),
  };
}

/** The space after `current` in the needs-you list, back to the first after the last. Null when nothing needs you. */
export function nextNeedsYou(list: readonly Worktree[], current: Id | null): Worktree | null {
  if (list.length === 0) return null;
  const at = list.findIndex((w) => w.id === current);
  return list[(at + 1) % list.length];
}

/**
 * The pane to focus in a space that needs you: an agent that waits, else an agent that died and that nobody saw. The
 * focus marks the dead agent as seen, so the space leaves the group.
 */
export function needsYouPane(agents: readonly AgentPresence[], hasPane: (id: Id) => boolean, worktreeId: Id): Id | null {
  const own = agents.filter((a) => a.worktree_id === worktreeId && hasPane(a.pane_id));
  const pick = own.find((a) => a.state === "waiting") ?? own.find((a) => effectiveState(a) === "dead" && !a.seen);
  return pick?.pane_id ?? null;
}
