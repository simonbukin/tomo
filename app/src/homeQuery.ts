import { byManualOrder, mainFirst, pinnedFirst } from "./order";
import { needsMeItem } from "./activityModel";
import { agentMark, effectiveState, type Status } from "./glyphs";
import { machineOf } from "./spaces";
import type { AgentPresence, AgentState, AttentionItem, HomeChip, HomeField, HomeGroup, HomeOrder, Id, Repo, SidebarSort, Worktree, WorktreePrefill } from "./types";

export interface QueryContext {
  repos: Repo[];
  agents: AgentPresence[];
  attention: AttentionItem[];
}

export const NO_TAG = "no tag";

export function repoName(repos: Repo[], repoId: string): string {
  return repos.find((r) => r.id === repoId)?.name ?? "?";
}

export function agentsOf(agents: AgentPresence[], worktreeId: string): AgentPresence[] {
  return agents.filter((a) => a.worktree_id === worktreeId && a.state !== "exited");
}

export function needsAttention(w: Worktree, ctx: QueryContext): boolean {
  return agentsOf(ctx.agents, w.id).some((a) => a.state === "waiting") || ctx.attention.some((a) => a.worktree_id === w.id && needsMeItem(a, ctx.agents));
}

const RANK: Partial<Record<AgentState, number>> = { waiting: 0, working: 2, done: 3, idle: 5, unknown: 6 };

/**
 * Where an agent ranks for the mark of its worktree, lowest first. See "A worktree" in docs/agent-states.md.
 * A sleeping agent ranks after every awake one, and one that slept after `done` first among them.
 */
export function agentRank(a: AgentPresence): number {
  if (a.sleep) return a.state === "done" ? 8 : 9;
  const state = effectiveState(a);
  return state === "dead" ? (a.seen ? 4 : 1) : (RANK[state] ?? 7);
}

export const mostUrgent = (agents: AgentPresence[]): AgentPresence | null =>
  agents.reduce<AgentPresence | null>((top, a) => (top && agentRank(top) <= agentRank(a) ? top : a), null);

/**
 * The agent whose mark is the mark of the worktree on every dense surface: the sidebar row, the Home card and row,
 * and the rail. Only agents count; a crash of an Action is a signal on the row. Null means no mark.
 */
export function worktreeLead(w: Worktree, ctx: Pick<QueryContext, "agents">): AgentPresence | null {
  return w.archived_at_ms ? null : mostUrgent(agentsOf(ctx.agents, w.id));
}

export function worktreeStatus(w: Worktree, ctx: Pick<QueryContext, "agents">): Status | null {
  const lead = worktreeLead(w, ctx);
  return lead && agentMark(lead);
}

export function matchesQuery(w: Worktree, query: string, ctx: QueryContext): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const hay = [w.name, w.branch ?? "", w.metadata.tags.join(" "), repoName(ctx.repos, w.repo_id), w.path]
    .join(" ")
    .toLowerCase();
  return hay.includes(q);
}

/** Sorts by `sort`, then puts the `pinned` worktrees first and the main worktree above them. */
export function sortWorktrees(list: Worktree[], sort: HomeOrder | SidebarSort, ctx: QueryContext, manual: string[] = [], pinned: readonly Id[] = []): Worktree[] {
  return mainFirst(pinnedFirst(sortedBy(list, sort, ctx, manual), pinned));
}

/** Sorts by `sort` alone, with no pinned or main worktree first. */
export function sortedBy(list: Worktree[], sort: HomeOrder | SidebarSort, ctx: QueryContext, manual: string[]): Worktree[] {
  if (sort === "manual") return byManualOrder(list, manual, (w) => w.id);
  const rank = (w: Worktree) => (needsAttention(w, ctx) ? 0 : agentsOf(ctx.agents, w.id).some((a) => a.state === "working") ? 1 : 2);
  const recent = (w: Worktree) => w.last_active_ms ?? 0;
  return [...list].sort((a, b) => {
    switch (sort) {
      case "name":
        return a.name.localeCompare(b.name);
      case "recent":
        return recent(b) - recent(a) || a.name.localeCompare(b.name);
      case "created":
        return (b.first_seen_ms ?? 0) - (a.first_seen_ms ?? 0) || a.name.localeCompare(b.name);
      case "attention":
        return rank(a) - rank(b) || recent(b) - recent(a) || a.name.localeCompare(b.name);
    }
  });
}

/** The tags after a board drag from the column `from` to the column `to`. Column keys are `#tag` or `NO_TAG`. */
export function movedTags(tags: readonly string[], from: string, to: string): string[] {
  const tagOf = (key: string) => (key === NO_TAG ? null : key.replace(/^#/, ""));
  const [source, target] = [tagOf(from), tagOf(to)];
  const kept = tags.filter((t) => t !== source);
  return target === null || kept.includes(target) ? kept : [...kept, target];
}

/** A new worktree for a tag starts in the repository of the tag's worktrees, when they share one. */
export function tagPrefill(tag: string, worktrees: readonly Worktree[]): WorktreePrefill {
  const repos = new Set(worktrees.map((w) => w.repo_id));
  return repos.size === 1 ? { repoId: [...repos][0], tags: [tag] } : { tags: [tag] };
}

/** The one word a Home row says about its agents. `waiting` is also a space where a checkpoint asks you. */
export type StateValue = "waiting" | "working" | "exited" | "done" | "idle" | "asleep" | "none";

export const STATE_ORDER: readonly StateValue[] = ["waiting", "working", "exited", "done", "idle", "asleep", "none"];

export const STATE_LABEL: Record<StateValue, string> = { waiting: "waiting", working: "working", exited: "exited", done: "done, not seen", idle: "idle", asleep: "asleep", none: "no agent" };

/** The glyph of a state, for a group head and a value in the filter. */
export const STATE_MARK: Record<StateValue, Status | null> = { waiting: "needs", working: "working", exited: "failed", done: "done", idle: "idle", asleep: "sleeping", none: null };

const STATE_OF: Record<Status, StateValue> = { needs: "waiting", working: "working", failed: "exited", done: "done", complete: "done", idle: "idle", unknown: "idle", sleeping: "asleep", "sleeping-done": "asleep" };

export function spaceState(w: Worktree, ctx: QueryContext): StateValue {
  if (w.archived_at_ms) return "none";
  if (needsAttention(w, ctx)) return "waiting";
  const status = worktreeStatus(w, ctx);
  return status ? STATE_OF[status] : "none";
}

export type PrState = "open" | "draft" | "merged" | "closed";

/** The pull request a Home row shows: `#412`, its state, and the color of that state. Addons supply it. */
export interface PrFact {
  text: string;
  state: PrState;
  color?: string;
}

/** What Home needs beyond the store's lists: the pull request of each space, the machines, and the clock. */
export interface HomeContext extends QueryContext {
  pulls: Readonly<Record<Id, PrFact>>;
  machines: readonly string[];
  nowMs: number;
}

/** The value of a field that a space does not have: no tag, no repo, no agent, no pull request. */
export const NONE = "@none";

/** The machine value of this Mac. A machine's own name can never start with `@`. */
export const LOCAL = "@local";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const ACTIVE_WINDOWS: readonly { value: string; ms: number }[] = [
  { value: "hour", ms: HOUR },
  { value: "day", ms: DAY },
  { value: "week", ms: 7 * DAY },
];

function activeValues(lastMs: number | null, nowMs: number): string[] {
  const age = lastMs === null ? Infinity : nowMs - lastMs;
  const within = ACTIVE_WINDOWS.filter((b) => age <= b.ms).map((b) => b.value);
  return within.length > 0 ? within : ["older"];
}

const orNone = (values: readonly string[]): string[] => (values.length > 0 ? [...values] : [NONE]);

/** The values that a space has for a field. Tags and agents can have several; every other field has one. */
export function valuesOf(w: Worktree, field: HomeField, ctx: HomeContext): string[] {
  switch (field) {
    case "state":
      return [spaceState(w, ctx)];
    case "agent":
      return orNone([...new Set(agentsOf(ctx.agents, w.id).map((a) => a.kind))]);
    case "repo":
      return [w.kind === "loose" || !w.repo_id ? NONE : w.repo_id];
    case "tag":
      return orNone(w.metadata.tags);
    case "machine":
      return [machineOf(w.id) ?? LOCAL];
    case "pr":
      return [ctx.pulls[w.id]?.state ?? NONE];
    case "branch":
      return [w.branch ?? NONE];
    case "active":
      return activeValues(w.last_active_ms, ctx.nowMs);
    case "archived":
      return [w.archived_at_ms ? "yes" : "no"];
  }
}

/** A chip with no value filters nothing. With values, a space matches when it has any of them; `is not` turns that over. */
export function chipMatches(w: Worktree, chip: HomeChip, ctx: HomeContext): boolean {
  if (chip.values.length === 0) return true;
  const has = valuesOf(w, chip.field, ctx);
  return chip.values.some((v) => has.includes(v)) !== chip.negate;
}

export interface FilterInput {
  chips: readonly HomeChip[];
  query: string;
  showArchived: boolean;
}

/** An archived space shows only when asked, or when a chip names Archived. */
export const archivedShown = (input: Omit<FilterInput, "query">): boolean =>
  input.showArchived || input.chips.some((c) => c.field === "archived" && c.values.length > 0);

/** The spaces that Home counts before any chip or search: the "M" of "N of M". */
export const spacesInScope = (list: readonly Worktree[], input: Omit<FilterInput, "query">): Worktree[] =>
  archivedShown(input) ? [...list] : list.filter((w) => !w.archived_at_ms);

/** Spaces that pass every chip and the search, out of `spacesInScope`. */
export function filterSpaces(list: readonly Worktree[], input: FilterInput, ctx: HomeContext): Worktree[] {
  return spacesInScope(list, input).filter((w) => matchesQuery(w, input.query, ctx) && input.chips.every((c) => chipMatches(w, c, ctx)));
}

/** How many spaces a value of a field would leave, given the other chips: under `is not`, the spaces without it. */
export function valueCounts(list: readonly Worktree[], input: FilterInput, field: HomeField, ctx: HomeContext, negate = false): (value: string) => number {
  const others = { ...input, chips: input.chips.filter((c) => c.field !== field), showArchived: input.showArchived || field === "archived" };
  const left = filterSpaces(list, others, ctx);
  const having = left
    .flatMap((w) => valuesOf(w, field, ctx))
    .reduce<Record<string, number>>((counts, v) => ({ ...counts, [v]: (counts[v] ?? 0) + 1 }), {});
  return (value) => (negate ? left.length - (having[value] ?? 0) : (having[value] ?? 0));
}

export const FIELD_ORDER: readonly HomeField[] = ["state", "agent", "repo", "tag", "machine", "pr", "branch", "active", "archived"];

export const FIELD_LABEL: Record<HomeField, string> = { state: "Agent state", agent: "Agent", repo: "Repo", tag: "Tag", machine: "Machine", pr: "Pull request", branch: "Branch", active: "Last active", archived: "Archived" };

export interface FieldOption {
  value: string;
  label: string;
}

const AGENT_KINDS = ["claude", "codex", "pi", "opencode"] as const;

const FIXED: Partial<Record<HomeField, readonly FieldOption[]>> = {
  state: STATE_ORDER.map((v) => ({ value: v, label: STATE_LABEL[v] })),
  agent: [...AGENT_KINDS.map((k) => ({ value: k, label: k })), { value: NONE, label: "no agent" }],
  pr: [
    { value: "open", label: "open" },
    { value: "draft", label: "draft" },
    { value: "merged", label: "merged" },
    { value: "closed", label: "closed" },
    { value: NONE, label: "no pull request" },
  ],
  active: [
    { value: "hour", label: "in the last hour" },
    { value: "day", label: "in the last day" },
    { value: "week", label: "in the last week" },
    { value: "older", label: "longer ago" },
  ],
  archived: [
    { value: "yes", label: "archived" },
    { value: "no", label: "not archived" },
  ],
};

const sortedUnique = (values: readonly string[]): string[] => [...new Set(values)].sort((a, b) => a.localeCompare(b));

/** The values a field offers in the filter. Fixed fields list every value; the rest list what the spaces have. */
export function fieldOptions(list: readonly Worktree[], field: HomeField, ctx: HomeContext): FieldOption[] {
  const fixed = FIXED[field];
  if (fixed) return [...fixed];
  const loose = list.some((w) => valuesOf(w, field, ctx).includes(NONE));
  const none = (label: string): FieldOption[] => (loose ? [{ value: NONE, label }] : []);
  switch (field) {
    case "repo":
      return [...[...ctx.repos].sort((a, b) => a.name.localeCompare(b.name)).map((r) => ({ value: r.id, label: r.name })), ...none("no repo")];
    case "tag":
      return [...sortedUnique(list.flatMap((w) => w.metadata.tags)).map((t) => ({ value: t, label: `#${t}` })), ...none(NO_TAG)];
    case "machine":
      return [{ value: LOCAL, label: "This Mac" }, ...sortedUnique([...ctx.machines, ...list.flatMap((w) => machineOf(w.id) ?? [])]).map((m) => ({ value: m, label: m }))];
    case "branch":
      return [...sortedUnique(list.flatMap((w) => w.branch ?? [])).map((b) => ({ value: b, label: b })), ...none("no branch")];
    default:
      return [];
  }
}

/** The label of a value in a chip, such as `waiting`, `#ui` or `This Mac`. A value that no option has shows as itself. */
export function valueLabel(field: HomeField, value: string, list: readonly Worktree[], ctx: HomeContext): string {
  return fieldOptions(list, field, ctx).find((o) => o.value === value)?.label ?? (value === NONE ? "none" : value);
}

export interface FieldHit {
  field: HomeField;
  /** A value of the field, or none when the field's own name matched. */
  value: FieldOption | null;
}

const rankOf = (label: string, q: string): number => (label.toLowerCase().startsWith(q) ? 0 : label.toLowerCase().includes(q) ? 1 : -1);

/**
 * What the typed text finds in the filter: fields whose name matches, then values of any field whose label matches,
 * the ones that start with the text first. "wai" finds Agent state › waiting.
 */
export function findInFilter(text: string, list: readonly Worktree[], ctx: HomeContext, limit = 12): FieldHit[] {
  const q = text.trim().toLowerCase();
  if (!q) return FIELD_ORDER.map((field) => ({ field, value: null }));
  const fields = FIELD_ORDER.filter((f) => rankOf(FIELD_LABEL[f], q) >= 0).map((field) => ({ field, value: null, rank: rankOf(FIELD_LABEL[field], q) }));
  const values = FIELD_ORDER.flatMap((field) => fieldOptions(list, field, ctx).map((value) => ({ field, value, rank: rankOf(value.label, q) }))).filter((h) => h.rank >= 0);
  return [...fields, ...values]
    .map((h, i) => ({ ...h, i }))
    .sort((a, b) => a.rank - b.rank || a.i - b.i)
    .slice(0, limit)
    .map(({ field, value }) => ({ field, value }));
}

/** The chips after a value is picked: the field's chip gains or loses the value; a chip with no value left goes away. */
export function toggleValue(chips: readonly HomeChip[], field: HomeField, value: string): HomeChip[] {
  const at = chips.findIndex((c) => c.field === field);
  if (at < 0) return [...chips, { field, negate: false, values: [value] }];
  const chip = chips[at];
  const values = chip.values.includes(value) ? chip.values.filter((v) => v !== value) : [...chip.values, value];
  return values.length === 0 ? chips.filter((_, i) => i !== at) : chips.map((c, i) => (i === at ? { ...c, values } : c));
}

export function setNegate(chips: readonly HomeChip[], field: HomeField, negate: boolean): HomeChip[] {
  return chips.map((c) => (c.field === field ? { ...c, negate } : c));
}

export function removeChip(chips: readonly HomeChip[], field: HomeField): HomeChip[] {
  return chips.filter((c) => c.field !== field);
}

const MACHINE_LOCAL_LABEL = "This Mac";

/** The groups a space belongs to: one for each tag, and one of every other grouping. */
export function groupKeys(w: Worktree, group: HomeGroup, ctx: HomeContext): string[] {
  switch (group) {
    case "state":
      return [spaceState(w, ctx)];
    case "tag":
      return w.metadata.tags.length > 0 ? w.metadata.tags.map((t) => `#${t}`) : [NO_TAG];
    case "repo":
      return [w.kind === "loose" || !w.repo_id ? "no repo" : repoName(ctx.repos, w.repo_id)];
    case "machine":
      return [machineOf(w.id) ?? MACHINE_LOCAL_LABEL];
    case "none":
      return [""];
  }
}

/** The heading of a group: `Waiting`, `Done, not seen`, `#ui`, `tomo`, `This Mac`. */
export function groupLabel(key: string, group: HomeGroup): string {
  if (group !== "state") return key;
  const word = key in STATE_LABEL ? STATE_LABEL[key as StateValue] : key;
  return word.charAt(0).toUpperCase() + word.slice(1);
}

function keyOrder(group: HomeGroup): (a: string, b: string) => number {
  if (group === "state") return (a, b) => STATE_ORDER.indexOf(a as StateValue) - STATE_ORDER.indexOf(b as StateValue);
  const last = (k: string) => (k.startsWith("no ") ? 1 : 0);
  const first = (k: string) => (group === "machine" && k === MACHINE_LOCAL_LABEL ? -1 : 0);
  return (a, b) => first(a) - first(b) || last(a) - last(b) || a.localeCompare(b);
}

/** Every group key that a grouping can have for these spaces and this context, for "Show empty groups". */
export function allGroupKeys(list: readonly Worktree[], group: HomeGroup, ctx: HomeContext): string[] {
  switch (group) {
    case "state":
      return STATE_ORDER.filter((v) => v !== "none");
    case "repo":
      return ctx.repos.map((r) => r.name);
    case "machine":
      return [MACHINE_LOCAL_LABEL, ...ctx.machines];
    default:
      return [...new Set(list.flatMap((w) => groupKeys(w, group, ctx)))];
  }
}

export interface SpaceGroup {
  key: string;
  items: Worktree[];
}

/** Spaces in groups, in a fixed order of keys. `empty` keys get a group even when no space is in it. */
export function groupSpaces(list: readonly Worktree[], group: HomeGroup, ctx: HomeContext, empty: readonly string[] = []): SpaceGroup[] {
  const pairs = list.flatMap((w) => groupKeys(w, group, ctx).map((key) => [key, w] as const));
  const keys = [...new Set([...pairs.map(([k]) => k), ...empty])].sort(keyOrder(group));
  return keys.map((key) => ({ key, items: pairs.filter(([k]) => k === key).map(([, w]) => w) }));
}

const PR_STATES: readonly PrState[] = ["open", "draft", "merged", "closed"];

/** What Home reads from a link that an addon gives a space: a pull request, a ticket or a town. */
export interface LinkFacts {
  label: string;
  text: string;
  color?: string;
  facts: readonly { text: string }[];
  current?: boolean;
  key?: string;
  tickets?: readonly string[];
}

/** The pull request of a space from its links: the current branch's first, else the newest. Its state is its first fact. */
export function prFactOf(links: readonly LinkFacts[]): PrFact | null {
  const requests = links.filter((l) => l.label === "PR");
  const pr = requests.find((l) => l.current) ?? requests[0];
  const state = pr?.facts[0]?.text as PrState | undefined;
  return pr && state && PR_STATES.includes(state) ? { text: pr.text, state, color: pr.color } : null;
}

/** The ticket of a space: a ticket link's key, else the first ticket that a pull request names. */
export const ticketOf = (links: readonly LinkFacts[]): string | null => links.find((l) => l.key)?.key ?? links.flatMap((l) => l.tickets ?? [])[0] ?? null;

/** The town of a space, when an addon links one. */
export const townOf = (links: readonly LinkFacts[]): string | null => links.find((l) => l.label === "Town")?.text ?? null;
