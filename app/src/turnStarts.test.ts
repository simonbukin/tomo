import { describe, expect, it } from "vitest";
import { turnStarts } from "./turnStarts";
import type { AgentPresence } from "./types";

const agent = (paneId: string, state: AgentPresence["state"], updatedAtMs: number, over: Partial<AgentPresence> = {}): AgentPresence => ({
  pane_id: paneId,
  worktree_id: "w1",
  kind: "claude",
  state,
  session_ref: null,
  authority: "report",
  updated_at_ms: updatedAtMs,
  pid: null,
  estimated: false,
  seen: false,
  ...over,
});

describe("the start of a turn", () => {
  it("keeps the first working report of a turn while later reports move updated_at_ms", () => {
    const first = turnStarts({}, { p1: agent("p1", "working", 1000) });
    expect(first).toEqual({ p1: 1000 });
    expect(turnStarts(first, { p1: agent("p1", "working", 9000) })).toEqual({ p1: 1000 });
  });

  it("forgets a turn that ends, so the next turn starts again", () => {
    const ended = turnStarts({ p1: 1000 }, { p1: agent("p1", "done", 5000) });
    expect(ended).toEqual({});
    expect(turnStarts(ended, { p1: agent("p1", "working", 7000) })).toEqual({ p1: 7000 });
  });

  it("counts a quiet agent with a running helper as working, and a sleeping agent as not", () => {
    const helper = { id: "s1", label: "explore", description: null, state: "working", started_at_ms: 1, updated_at_ms: 1 } as NonNullable<AgentPresence["subagents"]>[number];
    expect(turnStarts({}, { p1: agent("p1", "idle", 2000, { subagents: [helper] }), p2: agent("p2", "working", 3000, { sleep: "waking" }) })).toEqual({ p1: 2000 });
  });

  it("leaves the record it was given as it was", () => {
    const before = { p1: 1000, gone: 500 };
    turnStarts(before, { p1: agent("p1", "working", 2000) });
    expect(before).toEqual({ p1: 1000, gone: 500 });
  });
});
