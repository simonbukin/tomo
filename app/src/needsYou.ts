import { needsMeItem } from "./activityModel";
import { effectiveState } from "./glyphs";
import { agentsOf } from "./homeQuery";
import type { LensGroup } from "./lenses";
import type { State } from "./store";
import type { AgentPresence, AttentionItem, Id, Worktree } from "./types";

/** Why a space needs the person, most urgent first: an agent waits, something crashed, a checkpoint waits for review. */
export type Need = "waiting" | "crash" | "review";

const RANK: Record<Need, number> = { waiting: 0, crash: 1, review: 2 };

export interface NeedsContext {
  agents: readonly AgentPresence[];
  attention: readonly AttentionItem[];
}

interface Cause {
  need: Need;
  since: number;
}

const agentCauses = (a: AgentPresence): Cause[] => [
  ...(a.state === "waiting" ? [{ need: "waiting" as const, since: a.updated_at_ms }] : []),
  ...(a.subagents ?? []).filter((s) => s.state === "waiting").map((s) => ({ need: "waiting" as const, since: s.updated_at_ms })),
  ...(effectiveState(a) === "dead" && !a.seen ? [{ need: "crash" as const, since: a.updated_at_ms }] : []),
];

const ITEM_NEED: Partial<Record<AttentionItem["kind"], Need>> = { waiting: "waiting", crash: "crash", checkpoint: "review" };

const itemCause = (a: AttentionItem): Cause[] => {
  const need = ITEM_NEED[a.kind];
  return need ? [{ need, since: a.created_at_ms }] : [];
};

const byUrgency = (a: Cause, b: Cause): number => RANK[a.need] - RANK[b.need] || a.since - b.since;

/** The most urgent reason that a space needs the person, or null. An archived space needs nobody. */
export function spaceNeed(w: Worktree, ctx: NeedsContext): Cause | null {
  if (w.archived_at_ms) return null;
  const agents = [...ctx.agents];
  const causes = [
    ...agentsOf(agents, w.id).flatMap(agentCauses),
    ...ctx.attention.filter((a) => a.worktree_id === w.id && needsMeItem(a, agents)).flatMap(itemCause),
  ];
  return [...causes].sort(byUrgency)[0] ?? null;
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

export const needsYouOf = (s: Pick<State, "worktrees" | "agents" | "attention">): Worktree[] => needsYou(s.worktrees, { agents: Object.values(s.agents), attention: s.attention });

/** The space after `current` in the needs-you list, back to the first after the last. Null when nothing needs you. */
export function nextNeedsYou(list: readonly Worktree[], current: Id | null): Worktree | null {
  if (list.length === 0) return null;
  const at = list.findIndex((w) => w.id === current);
  return list[(at + 1) % list.length];
}

/**
 * The groups below the needs-you group, without the spaces that it shows, so each space is in the sidebar once.
 * A group that only held such spaces goes away; a group that was empty before (a missing repository) stays.
 */
export const withoutSpaces = (groups: readonly LensGroup[], shown: readonly Worktree[]): LensGroup[] =>
  groups.flatMap((g) => {
    const items = g.items.filter((w) => !shown.some((n) => n.id === w.id));
    return items.length === 0 && g.items.length > 0 ? [] : [{ ...g, items }];
  });

/** Every space in sidebar order with the spaces that need you first, each space once. */
export const needsFirst = (needs: readonly Worktree[], rest: readonly Worktree[]): Worktree[] => [...needs, ...rest.filter((w) => !needs.some((n) => n.id === w.id))];
