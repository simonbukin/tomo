import { describe, expect, it } from "vitest";
import { agentLines, aheadBehind, branchText, cardAgentLines, cardGit, cardProblemLines, cleanWords, homePath, placeLine, problemLines, question, retryOp, rowGroups, rowState, shortAge, shortCount, type RowInput } from "./rowModel";
import type { AgentPresence, AttentionItem, GitSummary, Subagent, Worktree } from "./types";

const worktree = (over: Partial<Worktree> = {}): Worktree => ({
  id: "w1",
  repo_id: "r1",
  kind: "worktree",
  path: "/Users/you/tomo/worktrees/tomo/kobe",
  name: "kobe",
  branch: "fix/login-redirect",
  head: "abc1234",
  detached: false,
  is_main: false,
  exists: true,
  git: null,
  metadata: { display_name: null, tags: [] },
  last_active_ms: null,
  first_seen_ms: null,
  archived_at_ms: null,
  archiving: false,
  tab_count: 0,
  pane_count: 0,
  ...over,
});

const agent = (pane: string, state: AgentPresence["state"], over: Partial<AgentPresence> = {}): AgentPresence => ({
  pane_id: pane,
  worktree_id: "w1",
  kind: "claude",
  state,
  session_ref: null,
  authority: "report",
  updated_at_ms: 0,
  pid: null,
  estimated: false,
  seen: false,
  ...over,
});

const sub = (id: string, state: AgentPresence["state"], description: string | null = `task ${id}`): Subagent => ({ id, label: "Explore", description, state, started_at_ms: 0, updated_at_ms: 0 });

const attention = (over: Partial<AttentionItem>): AttentionItem => ({ id: "a1", worktree_id: "w1", pane_id: "p1", level: "attention", message: "Claude is waiting for you", created_at_ms: 1, viewed_at_ms: null, kind: "waiting", url: null, agent_kind: "claude", resolved_at_ms: null, ...over });

const input = (over: Partial<RowInput> = {}): RowInput => ({ worktree: worktree(), agents: [], attention: [], exitCodes: {}, rowError: null, apps: [], ...over });

const texts = (lines: { label?: string; text?: string }[]) => lines.map((l) => [l.label, l.text].filter(Boolean).join(" "));

describe("agent lines on the row", () => {
  it("keeps the line of an idle or sleeping agent, so a turn never changes the height of the row", () => {
    const agents = [agent("p1", "idle"), agent("p2", "done", { sleep: "asleep" }), agent("p3", "idle", { sleep: "asleep" })];
    expect(agentLines(input({ agents })).map((l) => l.mark)).toEqual(["idle", "sleeping-done", "sleeping"]);
  });

  it("draws the kind alone for a working agent and a done one, with no state words", () => {
    const lines = agentLines(input({ agents: [agent("p1", "working"), agent("p2", "done", { kind: "codex" })] }));
    expect(texts(lines)).toEqual(["claude", "codex"]);
    expect(lines.map((l) => l.mark)).toEqual(["working", "done"]);
  });

  it("ticks what a working agent does now, and drops it when the agent stops working", () => {
    const [line] = agentLines(input({ agents: [agent("p1", "working", { activity: "Edit src/app.ts" })] }));
    expect(texts([line])).toEqual(["claude Edit src/app.ts"]);
    expect(line.ticker).toBe(true);
    const [waiting] = agentLines(input({ agents: [agent("p1", "waiting", { activity: "Edit src/app.ts" })] }));
    expect(waiting.ticker).toBeUndefined();
  });

  it("says the question when an agent needs you, and nothing when the only words are Tomo's own", () => {
    const needs = agent("p1", "waiting");
    expect(texts(agentLines(input({ agents: [needs], attention: [attention({})] })))).toEqual(["claude"]);
    const asked = attention({ id: "a2", message: "allow Bash: pnpm test --filter auth?", created_at_ms: 2 });
    const lines = agentLines(input({ agents: [needs], attention: [attention({}), asked] }));
    expect(texts(lines)).toEqual(["claude allow Bash: pnpm test --filter auth?"]);
    expect(lines[0].tone).toBe("warn");
    expect(question(needs, [{ ...asked, resolved_at_ms: 3 }])).toBeNull();
  });

  it("says the exit code of an agent that died, in red", () => {
    const lines = agentLines(input({ agents: [agent("p1", "dead")], exitCodes: { p1: 1 } }));
    expect(texts(lines)).toEqual(["claude exited 1"]);
    expect(lines[0]).toMatchObject({ mark: "failed", tone: "bad" });
    expect(texts(agentLines(input({ agents: [agent("p1", "dead")] })))).toEqual(["claude exited"]);
  });

  it("says no signal and waking, where the mark alone is not enough", () => {
    const lines = agentLines(input({ agents: [agent("p1", "unknown", { kind: "pi" }), agent("p2", "idle", { sleep: "waking" })] }));
    expect(texts(lines)).toEqual(["pi no signal", "claude waking"]);
    expect(lines[1]).toMatchObject({ mark: "archiving", title: "waking" });
  });

  it("puts every subagent one level in under its agent, in its own order, with no count of the rest", () => {
    const subs = ["a", "b", "c", "d", "e", "f"].map((id, i) => sub(id, i === 2 ? "waiting" : i === 3 ? "exited" : i === 4 ? "dead" : "working"));
    const lines = agentLines(input({ agents: [agent("p1", "working", { subagents: subs }), agent("p2", "working", { kind: "codex" })] }));
    expect(texts(lines)).toEqual(["claude", "task a", "task b", "task c", "task d", "task e", "task f", "codex"]);
    expect(lines.map((l) => !!l.sub)).toEqual([false, true, true, true, true, true, true, false]);
    expect(lines.slice(1, 7).map((l) => l.mark)).toEqual(["working", "working", "needs", "done", "failed", "working"]);
    expect(lines.slice(1, 7).map((l) => l.tone)).toEqual([undefined, undefined, "warn", undefined, "bad", undefined]);
  });

  it("keeps the line of a quiet agent that still holds subagents, and names a subagent with no task by its kind", () => {
    expect(texts(agentLines(input({ agents: [agent("p1", "idle", { subagents: [sub("a", "exited", null)] })] })))).toEqual(["claude", "Explore"]);
  });
});

describe("problem lines", () => {
  it("lists a failed operation, a review request, and a missing folder, in that order", () => {
    const lines = problemLines(
      input({
        worktree: worktree({ exists: false }),
        rowError: { op: "archive", message: "a pane still writes to the folder" },
        attention: [attention({ id: "cp", kind: "checkpoint", message: "a checkpoint asks for a review", pane_id: null })],
      }),
    );
    expect(texts(lines)).toEqual(["archive failed a pane still writes to the folder", "review a checkpoint asks for a review", "folder missing not found on disk"]);
    expect(lines.map((l) => l.mark)).toEqual(["failed", "needs", "unknown"]);
  });

  it("shows an archive in progress with the gray twinkle", () => {
    expect(problemLines(input({ worktree: worktree({ archiving: true }) }))).toEqual([{ key: "archiving", mark: "archiving", label: "archiving" }]);
  });
});

describe("the groups of a row", () => {
  it("keeps problems, agents, and apps apart, in that order", () => {
    const groups = rowGroups(
      input({
        agents: [agent("p1", "working")],
        rowError: { op: "rename", message: "the branch exists" },
        apps: [{ id: "web", mark: "working", label: "web", detail: ":3003" }, { id: "crash", mark: "failed", label: "Storybook", detail: "exited -1", bad: true }],
      }),
    );
    expect(texts(groups.problems)).toEqual(["rename failed the branch exists"]);
    expect(texts(groups.agents)).toEqual(["claude"]);
    expect(texts(groups.apps)).toEqual(["web :3003", "Storybook exited -1"]);
    expect(groups.apps.map((l) => l.tone)).toEqual(["mute", "bad"]);
  });

  it("draws no line on an archived row", () => {
    const groups = rowGroups(input({ worktree: worktree({ archived_at_ms: 1 }), agents: [agent("p1", "working")], rowError: { op: "restore", message: "x" }, apps: [{ id: "web", mark: "working", label: "web", detail: ":1" }] }));
    expect(groups).toEqual({ problems: [], agents: [], apps: [] });
  });
});

describe("the branch line", () => {
  it("names a detached head, and gives an archived worktree its branch alone", () => {
    expect(branchText(worktree({ detached: true, branch: null }))).toBe("detached abc1234");
    expect(branchText(worktree({ archived_at_ms: 1, branch: "feat/old-sync" }))).toBe("feat/old-sync");
  });
});

const NOW = 100 * 86_400_000;
const MIN = 60_000;

describe("the state column", () => {
  it("says a time as now, minutes, hours, then days", () => {
    expect([0, 4 * MIN, 59 * MIN, 2 * 60 * MIN, 25 * 60 * MIN, 3 * 1440 * MIN].map((ago) => shortAge(NOW - ago, NOW))).toEqual(["now", "4m", "59m", "2h", "1d", "3d"]);
  });

  it("gives the glyph of the lead agent and one word: the run time, waiting, or exited", () => {
    const w = worktree({ last_active_ms: NOW - 2 * 60 * MIN });
    expect(rowState(w, agent("p1", "working", { updated_at_ms: NOW - 4 * MIN }), false, NOW, null)).toEqual({ mark: "working", waking: false, offline: false, word: { kind: "text", text: "4m", tone: "busy" } });
    expect(rowState(w, agent("p1", "waiting"), false, NOW, null).word).toEqual({ kind: "text", text: "waiting", tone: "busy" });
    expect(rowState(w, agent("p1", "dead"), false, NOW, null)).toMatchObject({ mark: "failed", word: { text: "exited", tone: "bad" } });
  });

  it("measures a run time from the start of the turn, not from the last report", () => {
    const lead = agent("p1", "working", { updated_at_ms: NOW - 10_000 });
    expect(rowState(worktree(), lead, false, NOW, NOW - 20 * MIN).word).toEqual({ kind: "text", text: "20m", tone: "busy" });
    expect(rowState(worktree(), lead, false, NOW, null).word).toEqual({ kind: "text", text: "now", tone: "busy" });
  });

  it("shortens a large count to four characters at most", () => {
    expect([0, 999, 1000, 1234, 9999, 12_034, 999_999, 3_456_789].map(shortCount)).toEqual(["0", "999", "1k", "1.2k", "9.9k", "12k", "999k", "3.4M"]);
  });

  it("says the diff of a quiet space with changes, done for a turn nobody saw, else the age", () => {
    const changed = worktree({ git: { insertions: 354, deletions: 51 } as GitSummary, last_active_ms: NOW - 60 * MIN });
    expect(rowState(changed, agent("p1", "done"), false, NOW, null).word).toEqual({ kind: "diff", add: "354", del: "51" });
    const huge = worktree({ git: { insertions: 12_034, deletions: 8812 } as GitSummary });
    expect(rowState(huge, null, false, NOW, null).word).toEqual({ kind: "diff", add: "12k", del: "8.8k" });
    expect(rowState(worktree(), agent("p1", "done"), false, NOW, null).word).toEqual({ kind: "text", text: "done", tone: "ok" });
    expect(rowState(worktree({ last_active_ms: NOW - 60 * MIN }), agent("p1", "idle"), false, NOW, null)).toMatchObject({ mark: "idle", word: { text: "1h", tone: "quiet" } });
    expect(rowState(worktree({ last_active_ms: NOW - 60 * MIN }), null, false, NOW, null)).toMatchObject({ mark: null, word: { text: "1h" } });
    expect(rowState(worktree(), null, false, NOW, null).word).toBeNull();
  });

  it("shows the offline glyph for a machine that is down, the archive in progress, and the blue ring of a waking agent", () => {
    const w = worktree({ last_active_ms: NOW - 5 * MIN });
    expect(rowState(w, agent("p1", "working"), true, NOW, null)).toEqual({ mark: null, waking: false, offline: true, word: { kind: "text", text: "5m", tone: "quiet" } });
    expect(rowState(worktree({ archiving: true }), agent("p1", "working"), false, NOW, null)).toMatchObject({ mark: "archiving", word: { text: "archiving" } });
    expect(rowState(w, agent("p1", "idle", { sleep: "waking" }), false, NOW, null)).toMatchObject({ waking: true, word: { text: "waking" } });
  });

  it("retries an archive and a restore, and nothing else", () => {
    expect(["archive", "restore", "rename", "open"].map(retryOp)).toEqual(["archive", "restore", null, null]);
  });

  it("puts the repository and the branch on the second line, and the folder of a plain space", () => {
    expect(placeLine(worktree(), "tomo")).toEqual({ repo: "tomo", where: "fix/login-redirect" });
    expect(placeLine(worktree({ kind: "loose", path: "/Users/you/scratch", branch: null }), "tomo")).toEqual({ repo: null, where: "~/scratch" });
  });
});

describe("the hover card", () => {
  it("gives each agent one line: its kind, its state in words, and for how long", () => {
    const agents = [agent("p1", "working", { updated_at_ms: NOW - 4 * MIN }), agent("p2", "done", { kind: "opencode", updated_at_ms: NOW - 12 * MIN }), agent("p3", "dead"), agent("p4", "idle", { sleep: "asleep" })];
    const lines = cardAgentLines(input({ agents, exitCodes: { p3: 2 } }), NOW);
    expect(lines.map((l) => [l.who, l.words, l.tone, l.meta])).toEqual([
      ["claude", "working", "busy", "4m"],
      ["opencode", "done", "ok", "12m"],
      ["claude", "exited 2", "bad", "100d"],
      ["claude", "asleep", "quiet", "100d"],
    ]);
  });

  it("says a failed operation, a review and a missing folder as lines of their own", () => {
    const review = attention({ id: "c1", kind: "checkpoint", message: "ready", created_at_ms: NOW - 40 * MIN });
    const lines = cardProblemLines(input({ worktree: worktree({ exists: false }), rowError: { op: "archive", message: "uncommitted changes" }, attention: [review] }), NOW);
    expect(lines.map((l) => [l.mark, l.words, l.meta])).toEqual([
      ["failed", "Archive failed: uncommitted changes", undefined],
      ["needs", "claude asks for a review", "40m"],
      ["unknown", "folder missing", undefined],
    ]);
  });

  it("puts the diff, the files and ahead or behind on one git line", () => {
    const git = cardGit(worktree({ git: { insertions: 148, deletions: 62, files_changed: 5, untracked: 1, ahead: 2, behind: 0, upstream: "origin/kobe" } as GitSummary }))!;
    expect(git).toEqual({ add: 148, del: 62, files: 6, ahead: 2, behind: 0, upstream: true });
    expect(aheadBehind(git)).toBe("↑2");
    expect(aheadBehind({ ...git, ahead: 0 })).toBe("");
    expect(cardGit(worktree())).toBeNull();
  });

  it("says a clean branch is up to date only when it has an upstream", () => {
    const clean = { add: 0, del: 0, files: 0, ahead: 0, behind: 0, upstream: true };
    expect(cleanWords(clean)).toBe("clean, up to date");
    expect(cleanWords({ ...clean, ahead: 1 })).toBe("clean");
    expect(cleanWords({ ...clean, upstream: false })).toBe("clean, no upstream");
  });

  it("shortens a home path", () => {
    expect(homePath("/Users/you/tomo/worktrees/tomo/kobe")).toBe("~/tomo/worktrees/tomo/kobe");
  });
});
