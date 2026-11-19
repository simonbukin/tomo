import type { AppLine } from "./addons/types";
import { agentMark, effectiveState, subagentStatus, type Mark } from "./glyphs";
import type { RowError } from "./store";
import { KIND_LABEL, type AgentKind, type AgentPresence, type AgentState, type AttentionItem, type Id, type Subagent, type Worktree } from "./types";

export type Tone = "warn" | "bad" | "mute";

/**
 * One line of a worktree row or its hover card: `[mark] label  text`. A `sub` line is one level in, with a small mark.
 * `kind` (mono, muted, before the text) and `meta` (at the right) show only in the hover card.
 */
export interface Line {
  key: string;
  mark: Mark;
  title?: string;
  label?: string;
  text?: string;
  tone?: Tone;
  sub?: boolean;
  kind?: string;
  /** The agent of a head line, so a look can show its mark before the label. */
  agent?: AgentKind;
  meta?: string;
  /** The text is what the agent does now: one line that decodes in place when it changes. */
  ticker?: boolean;
  /** The live pane that runs what the line shows, so the hover card can go to it or kill its processes. */
  paneId?: Id;
  /** The address that a click on the line opens. */
  url?: string;
}

/** What a row knows about one worktree. The row reads it from the store; the rules below only read it. */
export interface RowInput {
  worktree: Worktree;
  agents: readonly AgentPresence[];
  /** The attention items of this worktree. */
  attention: readonly AttentionItem[];
  /** The exit code of the pane of each agent, by pane id. */
  exitCodes: Readonly<Record<Id, number | null>>;
  rowError: RowError | null;
  apps: readonly AppLine[];
}

/** The three groups of a row, in this order. An empty group draws nothing. */
export interface RowGroups {
  problems: Line[];
  agents: Line[];
  apps: Line[];
}

const open = (a: AttentionItem) => a.resolved_at_ms == null;

/** What an agent asks, when it asked something. Tomo's own "Claude is waiting for you" says no more than the mark does. */
export function question(agent: AgentPresence, attention: readonly AttentionItem[]): string | null {
  const generic = `${KIND_LABEL[agent.kind]} is waiting for you`;
  const asked = attention.filter((a) => open(a) && a.kind === "waiting" && a.pane_id === agent.pane_id && a.message !== generic);
  return asked.sort((a, b) => b.created_at_ms - a.created_at_ms)[0]?.message ?? null;
}

export function problemLines(input: RowInput): Line[] {
  const w = input.worktree;
  if (w.archived_at_ms) return [];
  const e = input.rowError;
  const reviews = input.attention.filter((a) => open(a) && a.kind === "checkpoint");
  const lines: (Line | false)[] = [
    !!w.archiving && { key: "archiving", mark: "archiving", label: "archiving" },
    !!e && { key: "row-error", mark: "failed", label: `${e.op} failed`, text: e.message, tone: "bad" },
    ...reviews.map((a): Line => ({ key: `review:${a.id}`, mark: "needs", label: "review", text: a.message, tone: "warn" })),
    !w.exists && { key: "missing", mark: "unknown", label: "folder missing", text: "not found on disk", tone: "mute" },
  ];
  return lines.filter((l) => l !== false);
}

/** The words of an agent where its mark cannot say it: the question, the exit code, no signal, waking. */
function agentWords(agent: AgentPresence, input: RowInput): Pick<Line, "text" | "tone" | "ticker"> {
  if (agent.sleep === "waking") return { text: "waking", tone: "mute" };
  const state = effectiveState(agent);
  if (state === "waiting") {
    const asked = question(agent, input.attention);
    return asked ? { text: asked, tone: "warn" } : {};
  }
  if (state === "dead") {
    const code = input.exitCodes[agent.pane_id];
    return { text: code == null ? "exited" : `exited ${code}`, tone: "bad" };
  }
  if (state === "unknown") return { text: "no signal", tone: "mute" };
  if (state === "working" && agent.activity) return { text: agent.activity, ticker: true };
  return {};
}

const subTone = (s: Subagent): Tone | undefined => (s.state === "waiting" ? "warn" : s.state === "dead" ? "bad" : undefined);

const agentMarkOf = (agent: AgentPresence): Pick<Line, "mark" | "title"> => (agent.sleep === "waking" ? { mark: "archiving", title: "waking" } : { mark: agentMark(agent) });

/**
 * One line per live agent, then every subagent of it one level in. An idle or sleeping agent keeps its line, so a
 * turn that starts or ends changes a mark and some words, and never the height of the row.
 */
export function agentLines(input: RowInput): Line[] {
  if (input.worktree.archived_at_ms) return [];
  return input.agents.flatMap((a) => {
    const subs = a.subagents ?? [];
    const mark = agentMarkOf(a);
    const head: Line = { key: a.pane_id, ...mark, label: a.kind, agent: a.kind, ...agentWords(a, input) };
    const lines = subs.map((s, i): Line => ({ key: `${a.pane_id}:${s.id ?? `launch-${i}`}`, mark: subagentStatus(s.state), sub: true, text: s.description ?? s.label, tone: subTone(s) }));
    return [head, ...lines];
  });
}

export const appLinesOf = (input: RowInput): Line[] =>
  input.worktree.archived_at_ms ? [] : input.apps.map((l) => ({ key: l.id, mark: l.mark, label: l.label, text: l.detail, tone: l.bad ? "bad" : "mute" }));

export const rowGroups = (input: RowInput): RowGroups => ({ problems: problemLines(input), agents: agentLines(input), apps: appLinesOf(input) });

/** The branch line: the branch, or the detached head. A caller shows an archived space its own way. */
export const branchText = (w: Worktree): string => (w.detached ? `detached ${w.head.slice(0, 7)}` : (w.branch ?? ""));

/** A path under the home folder as `~/...`. */
export const homePath = (path: string): string => path.replace(/^\/Users\/[^/]+(?=\/|$)/, "~");

/** A time as the state column says it: `now`, `4m`, `2h`, `3d`. */
export function shortAge(sinceMs: number, now: number): string {
  const min = Math.floor(Math.max(0, now - sinceMs) / 60_000);
  if (min < 1) return "now";
  if (min < 60) return `${min}m`;
  if (min < 24 * 60) return `${Math.floor(min / 60)}h`;
  return `${Math.floor(min / (24 * 60))}d`;
}

/** The colour of the word under the glyph: yellow busy or asking, red stopped, green done, grey quiet. */
export type WordTone = "busy" | "bad" | "ok" | "quiet";

/** The one short word under the glyph of a row: a word, or the diff of an idle space with changes, its counts short. */
export type StateWord = { kind: "text"; text: string; tone: WordTone } | { kind: "diff"; add: string; del: string };

/** A count in at most four characters: `999`, `1.2k`, `12k`, `3.4M`. */
export function shortCount(n: number): string {
  const short = (value: number, unit: string) => (value < 10 ? `${Math.floor(value * 10) / 10}${unit}` : `${Math.floor(value)}${unit}`);
  if (n < 1000) return `${n}`;
  if (n < 1_000_000) return short(n / 1000, "k");
  return short(n / 1_000_000, "M");
}

/** What the state column of a row shows. `offline` draws the machine-down glyph instead of a state mark. */
export interface RowState {
  mark: Mark;
  waking: boolean;
  offline: boolean;
  word: StateWord | null;
}

const word = (text: string, tone: WordTone): StateWord => ({ kind: "text", text, tone });

const diffOf = (w: Worktree): StateWord | null => {
  const g = w.git;
  return g && (g.insertions > 0 || g.deletions > 0) ? { kind: "diff", add: shortCount(g.insertions), del: shortCount(g.deletions) } : null;
};

const ageOf = (w: Worktree, now: number): StateWord | null => (w.last_active_ms != null ? word(shortAge(w.last_active_ms, now), "quiet") : null);

/**
 * The state column of a row: the glyph of the most urgent agent and one word under it. A working agent says how long
 * its turn has run, from `turnStartMs` when the turn's start is known. A waiting agent says "waiting", a dead one
 * "exited". A quiet space says its diff when it has changes, else "done" for a turn nobody saw, else its age. A space
 * on a machine that is down shows the offline glyph and its age.
 */
export function rowState(w: Worktree, lead: AgentPresence | null, offline: boolean, now: number, turnStartMs: number | null): RowState {
  const quiet = (done: boolean): StateWord | null => diffOf(w) ?? (done ? word("done", "ok") : ageOf(w, now));
  if (offline) return { mark: null, waking: false, offline: true, word: ageOf(w, now) };
  if (w.archiving) return { mark: "archiving", waking: false, offline: false, word: word("archiving", "quiet") };
  if (w.archived_at_ms || !lead) return { mark: null, waking: false, offline: false, word: quiet(false) };
  const mark = agentMark(lead);
  const base = { mark, waking: lead.sleep === "waking", offline: false };
  if (lead.sleep) return { ...base, word: lead.sleep === "waking" ? word("waking", "quiet") : quiet(false) };
  const state = effectiveState(lead);
  if (state === "working") return { ...base, word: word(shortAge(turnStartMs ?? lead.updated_at_ms, now), "busy") };
  if (state === "waiting") return { ...base, word: word("waiting", "busy") };
  if (state === "dead") return { ...base, word: word("exited", "bad") };
  return { ...base, word: quiet(state === "done") };
}

/** What a retry of a failed row operation runs again. An operation with no retry only clears. */
export type RetryOp = "archive" | "restore";

export const retryOp = (op: string): RetryOp | null => (op === "archive" || op === "restore" ? op : null);

/** The second line of a row: the repository and the branch of a worktree, the folder of a plain space. */
export function placeLine(w: Worktree, repo: string | undefined): { repo: string | null; where: string } {
  if (w.kind === "loose") return { repo: null, where: homePath(w.path) };
  return { repo: repo ?? null, where: branchText(w) };
}

/** One fact of the hover card: a mark or an agent's own mark, who, the state in words, and a time at the right. */
export interface CardLine {
  key: string;
  mark: Mark;
  waking?: boolean;
  agent?: AgentKind;
  who?: string;
  words: string;
  tone: WordTone;
  meta?: string;
}

const CARD_WORDS: Record<AgentState, [string, WordTone]> = {
  working: ["working", "busy"],
  waiting: ["waiting", "busy"],
  done: ["done", "ok"],
  idle: ["idle", "quiet"],
  dead: ["exited", "bad"],
  exited: ["exited", "quiet"],
  unknown: ["no signal", "quiet"],
};

function cardWords(a: AgentPresence, exitCode: number | null): [string, WordTone] {
  if (a.sleep) return [a.sleep === "waking" ? "waking" : "asleep", "quiet"];
  const state = effectiveState(a);
  if (state === "dead" && exitCode != null) return [`exited ${exitCode}`, "bad"];
  return CARD_WORDS[state];
}

const upperFirst = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** The lines of the hover card that say what needs care: a review, a failed operation, a missing folder. */
export function cardProblemLines(input: RowInput, now: number): CardLine[] {
  const w = input.worktree;
  if (w.archived_at_ms) return [];
  const e = input.rowError;
  const reviews = input.attention.filter((a) => open(a) && a.kind === "checkpoint");
  const lines: (CardLine | false)[] = [
    !!w.archiving && { key: "archiving", mark: "archiving", words: "archiving", tone: "quiet" },
    !!e && { key: "row-error", mark: "failed", words: `${upperFirst(e.op)} failed: ${e.message}`, tone: "bad" },
    ...reviews.map((a): CardLine => ({ key: `review:${a.id}`, mark: "needs", words: `${a.agent_kind ?? "tomo"} asks for a review`, tone: "quiet", meta: shortAge(a.created_at_ms, now) })),
    !w.exists && { key: "missing", mark: "unknown", words: "folder missing", tone: "quiet" },
  ];
  return lines.filter((l) => l !== false);
}

/** One line per agent: its mark, its kind, its state in words, and how long it has been in that state. */
export const cardAgentLines = (input: RowInput, now: number): CardLine[] =>
  input.worktree.archived_at_ms
    ? []
    : input.agents.map((a) => {
        const [words, tone] = cardWords(a, input.exitCodes[a.pane_id] ?? null);
        return { key: a.pane_id, mark: agentMark(a), waking: a.sleep === "waking", agent: a.kind, who: a.kind, words, tone, meta: shortAge(a.updated_at_ms, now) };
      });

/** The git line of the hover card: the diff and the files changed, and how far the branch is from its upstream. */
export interface CardGit {
  add: number;
  del: number;
  files: number;
  ahead: number;
  behind: number;
  /** The branch tracks an upstream branch, so ahead and behind mean something. */
  upstream: boolean;
}

export function cardGit(w: Worktree): CardGit | null {
  const g = w.git;
  if (!g || w.archived_at_ms) return null;
  return { add: g.insertions, del: g.deletions, files: g.files_changed + g.untracked, ahead: g.ahead ?? 0, behind: g.behind ?? 0, upstream: !!g.upstream };
}

/** `↑2 ↓1`, with a side only when it is not zero. Empty when the branch is level with its upstream. */
export const aheadBehind = (g: CardGit): string => [g.ahead > 0 && `↑${g.ahead}`, g.behind > 0 && `↓${g.behind}`].filter(Boolean).join(" ");

/** The words of a clean worktree: whether its branch is level with its upstream, or has none. */
export function cleanWords(g: CardGit): string {
  if (!g.upstream) return "clean, no upstream";
  return aheadBehind(g) ? "clean" : "clean, up to date";
}

export const fileCount = (n: number): string => `${n} ${n === 1 ? "file" : "files"}`;
