import { describe, expect, it } from "vitest";
import type { LensGroup } from "./lenses";
import { needsFirst, needsYou, needsYouPane, nextNeedsYou, spaceNeed, withoutSpaces } from "./needsYou";
import { aWorktree } from "./test-fixtures";
import type { AgentPresence, AttentionItem, Subagent } from "./types";

const agent = (worktree: string, state: AgentPresence["state"], over: Partial<AgentPresence> = {}): AgentPresence => ({
  pane_id: `${worktree}-p`,
  worktree_id: worktree,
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

const item = (worktree: string, kind: AttentionItem["kind"], created: number, over: Partial<AttentionItem> = {}): AttentionItem => ({
  id: `${worktree}-${kind}`,
  worktree_id: worktree,
  pane_id: null,
  level: "attention",
  message: "",
  created_at_ms: created,
  viewed_at_ms: null,
  kind,
  url: null,
  agent_kind: null,
  resolved_at_ms: null,
  ...over,
});

const sub = (state: Subagent["state"], at: number): Subagent => ({ id: "s", label: "Explore", description: "task", state, started_at_ms: at, updated_at_ms: at });

const ws = (...ids: string[]) => ids.map((id) => aWorktree({ id, name: id }));
const ids = (list: { id: string }[]) => list.map((w) => w.id);

describe("which spaces need you", () => {
  it("counts a waiting agent, a waiting subagent, an unseen dead agent, a crash and a checkpoint", () => {
    const agents = [agent("wait", "waiting"), agent("sub", "working", { subagents: [sub("waiting", 3)] }), agent("dead", "dead"), agent("seen", "dead", { seen: true }), agent("busy", "working")];
    const attention = [item("crash", "crash", 1), item("review", "checkpoint", 1)];
    const list = needsYou(ws("busy", "crash", "dead", "review", "seen", "sub", "wait"), { agents, attention });
    expect(ids(list).sort()).toEqual(["crash", "dead", "review", "sub", "wait"]);
  });

  it("ignores an archived space, a viewed crash and a resolved checkpoint", () => {
    const attention = [item("a", "crash", 1, { viewed_at_ms: 2 }), item("b", "checkpoint", 1, { resolved_at_ms: 2 })];
    const archived = aWorktree({ id: "c", name: "c", archived_at_ms: 1 });
    expect(needsYou([...ws("a", "b"), archived], { agents: [agent("c", "waiting")], attention })).toEqual([]);
  });

  it("counts a space on another machine", () => {
    expect(ids(needsYou(ws("studio/x"), { agents: [agent("studio/x", "waiting")], attention: [] }))).toEqual(["studio/x"]);
  });

  it("puts a waiting agent before a crash and a crash before a review, the longest wait first in each kind", () => {
    const agents = [agent("late", "waiting", { updated_at_ms: 9 }), agent("early", "waiting", { updated_at_ms: 2 })];
    const attention = [item("review", "checkpoint", 0), item("crash", "crash", 0)];
    expect(ids(needsYou(ws("review", "crash", "late", "early"), { agents, attention }))).toEqual(["early", "late", "crash", "review"]);
  });

  it("ranks a waiting agent by the start of its wait, not by its last report", () => {
    const waitedFirst = agent("first", "waiting", { updated_at_ms: 90 });
    const waitedLater = agent("later", "waiting", { updated_at_ms: 20 });
    const attention = [item("first", "waiting", 10, { pane_id: "first-p", viewed_at_ms: 11 }), item("later", "waiting", 15, { pane_id: "later-p" })];
    expect(ids(needsYou(ws("later", "first"), { agents: [waitedFirst, waitedLater], attention }))).toEqual(["first", "later"]);
    const [w] = ws("first");
    expect(spaceNeed(w, { agents: [waitedFirst], attention: [...attention, item("first", "waiting", 5, { id: "old", pane_id: "first-p", resolved_at_ms: 6 })] })).toEqual({ need: "waiting", since: 10 });
  });

  it("gives a space its most urgent need", () => {
    const [w] = ws("w");
    expect(spaceNeed(w, { agents: [agent("w", "waiting", { updated_at_ms: 5 })], attention: [item("w", "checkpoint", 1)] })).toEqual({ need: "waiting", since: 5 });
  });
});

describe("the needs-you group in the sidebar", () => {
  const group = (key: string, items: string[]): LensGroup => ({ key, label: key, repo: null, prefill: {}, items: ws(...items) });

  it("takes its spaces out of the groups below, and drops a group that only held them", () => {
    const below = withoutSpaces([group("pinned", ["a"]), group("r1", ["a", "b"]), group("r2", ["c"]), group("missing", [])], ws("a", "c"));
    expect(below.map((g) => [g.key, ids(g.items)])).toEqual([
      ["r1", ["b"]],
      ["missing", []],
    ]);
  });

  it("puts its spaces first in the sidebar order, each space once", () => {
    expect(ids(needsFirst(ws("c"), ws("a", "b", "c")))).toEqual(["c", "a", "b"]);
  });
});

describe("the next space that needs you", () => {
  const list = ws("a", "b", "c");

  it("goes to the first one from a space that does not need you", () => {
    expect(nextNeedsYou(list, "x")?.id).toBe("a");
    expect(nextNeedsYou(list, null)?.id).toBe("a");
  });

  it("goes to the one after the current space and back to the first after the last", () => {
    expect(nextNeedsYou(list, "a")?.id).toBe("b");
    expect(nextNeedsYou(list, "c")?.id).toBe("a");
  });

  it("goes nowhere when nothing needs you", () => {
    expect(nextNeedsYou([], "a")).toBeNull();
  });

  it("focuses the agent that waits, else the agent that died unseen", () => {
    const panes = (...ids: string[]) => (id: string) => ids.includes(id);
    const dead = agent("w", "dead", { pane_id: "dead" });
    const waiting = agent("w", "waiting", { pane_id: "wait" });
    expect(needsYouPane([dead, waiting], panes("dead", "wait"), "w")).toBe("wait");
    expect(needsYouPane([dead], panes("dead"), "w")).toBe("dead");
    expect(needsYouPane([{ ...dead, seen: true }], panes("dead"), "w")).toBeNull();
    expect(needsYouPane([dead], panes(), "w")).toBeNull();
    expect(needsYouPane([dead], panes("dead"), "x")).toBeNull();
  });
});
