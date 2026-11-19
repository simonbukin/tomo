import { describe, expect, it } from "vitest";
import {
  allGroupKeys,
  chipMatches,
  fieldOptions,
  filterSpaces,
  findInFilter,
  groupLabel,
  groupSpaces,
  LOCAL,
  movedTags,
  needsAttention,
  NO_TAG,
  NONE,
  prFactOf,
  removeChip,
  setNegate,
  sortWorktrees,
  spacesInScope,
  spaceState,
  ticketOf,
  toggleValue,
  townOf,
  valueCounts,
  valueLabel,
  valuesOf,
  worktreeStatus,
  type HomeContext,
  type LinkFacts,
  type QueryContext,
} from "./homeQuery";
import type { AgentPresence, HomeChip, Worktree } from "./types";

function wt(id: string, extra: Partial<Worktree> = {}): Worktree {
  return {
    id, repo_id: "r1", kind: "worktree", path: `/w/${id}`, name: id, branch: "main", head: "abc", detached: false, is_main: false, exists: true, git: null,
    metadata: { display_name: null, tags: [] }, last_active_ms: null, first_seen_ms: null, archived_at_ms: null, archiving: false, tab_count: 0, pane_count: 0, ...extra,
  };
}
const agent = (worktree_id: string, state: AgentPresence["state"], kind: AgentPresence["kind"] = "claude"): AgentPresence => ({ pane_id: `p-${worktree_id}-${kind}`, worktree_id, kind, state, session_ref: null, authority: "lifecycle", updated_at_ms: 0, pid: null, estimated: false, seen: false });
const HOUR = 3_600_000;
const NOW = 1_000 * HOUR;
const ctx: HomeContext = {
  repos: [{ id: "r1", name: "acme", path: "/r1", exists: true, remote_url: null }, { id: "r2", name: "bolt", path: "/r2", exists: true, remote_url: null }],
  agents: [agent("a", "waiting"), agent("b", "working"), agent("b", "idle", "codex")],
  attention: [],
  pulls: { a: { text: "#12", state: "open" }, b: { text: "#14", state: "draft" } },
  machines: ["jimbo"],
  nowMs: NOW,
};
const list = [
  wt("a", { metadata: { display_name: null, tags: ["lr", "merged"] }, last_active_ms: NOW - HOUR / 2 }),
  wt("b", { metadata: { display_name: null, tags: ["exploring"] }, last_active_ms: NOW - 3 * HOUR, branch: "feat/b" }),
  wt("c", { archived_at_ms: 10, first_seen_ms: 99 }),
  wt("jimbo/d", { repo_id: "r2", last_active_ms: NOW - 30 * 24 * HOUR }),
];
const chip = (field: HomeChip["field"], values: string[], negate = false): HomeChip => ({ field, negate, values });
const ids = (ws: Worktree[]) => ws.map((w) => w.id);
const input = (chips: HomeChip[], query = "", showArchived = false) => ({ chips, query, showArchived });

describe("home filter", () => {
  it("hides archived spaces unless asked, or unless a chip names Archived", () => {
    expect(ids(filterSpaces(list, input([]), ctx))).toEqual(["a", "b", "jimbo/d"]);
    expect(filterSpaces(list, input([], "", true), ctx)).toHaveLength(4);
    expect(ids(filterSpaces(list, input([chip("archived", ["yes"])]), ctx))).toEqual(["c"]);
  });

  it("counts the archived spaces in the total whenever it shows them, so N of M never has N over M", () => {
    expect(spacesInScope(list, input([]))).toHaveLength(3);
    expect(spacesInScope(list, input([chip("archived", [])]))).toHaveLength(3);
    const archived = input([chip("archived", ["yes", "no"])]);
    expect(spacesInScope(list, archived)).toHaveLength(4);
    expect(filterSpaces(list, archived, ctx).length).toBeLessThanOrEqual(spacesInScope(list, archived).length);
  });

  it("matches any value inside a chip, and every chip", () => {
    expect(ids(filterSpaces(list, input([chip("tag", ["merged", "exploring"])]), ctx))).toEqual(["a", "b"]);
    expect(ids(filterSpaces(list, input([chip("tag", ["exploring"]), chip("state", ["waiting"])]), ctx))).toEqual([]);
    expect(ids(filterSpaces(list, input([chip("state", ["waiting", "working"]), chip("repo", ["r1"])]), ctx))).toEqual(["a", "b"]);
  });

  it("turns a chip over with is not", () => {
    expect(ids(filterSpaces(list, input([chip("machine", [LOCAL], true)]), ctx))).toEqual(["jimbo/d"]);
    expect(ids(filterSpaces(list, input([chip("tag", [NONE], true)]), ctx))).toEqual(["a", "b"]);
  });

  it("searches the name, the branch, the tags and the repo", () => {
    expect(ids(filterSpaces(list, input([], "LR"), ctx))).toEqual(["a"]);
    expect(ids(filterSpaces(list, input([], "feat/"), ctx))).toEqual(["b"]);
    expect(ids(filterSpaces(list, input([], "bolt"), ctx))).toEqual(["jimbo/d"]);
  });

  it("filters nothing with a chip that has no value", () => {
    expect(chipMatches(list[0], chip("tag", []), ctx)).toBe(true);
  });

  it("reads every field of a space", () => {
    const [a, b, c, d] = list;
    expect(valuesOf(a, "state", ctx)).toEqual(["waiting"]);
    expect(valuesOf(b, "agent", ctx)).toEqual(["claude", "codex"]);
    expect(valuesOf(d, "agent", ctx)).toEqual([NONE]);
    expect(valuesOf(wt("x", { kind: "loose", repo_id: "" }), "repo", ctx)).toEqual([NONE]);
    expect(valuesOf(d, "machine", ctx)).toEqual(["jimbo"]);
    expect(valuesOf(a, "machine", ctx)).toEqual([LOCAL]);
    expect([valuesOf(a, "pr", ctx), valuesOf(d, "pr", ctx)]).toEqual([["open"], [NONE]]);
    expect(valuesOf(b, "branch", ctx)).toEqual(["feat/b"]);
    expect([valuesOf(a, "active", ctx), valuesOf(b, "active", ctx), valuesOf(d, "active", ctx), valuesOf(c, "active", ctx)]).toEqual([["hour", "day", "week"], ["day", "week"], ["older"], ["older"]]);
    expect([valuesOf(a, "archived", ctx), valuesOf(c, "archived", ctx)]).toEqual([["no"], ["yes"]]);
  });

  it("names the state of a space in one word, and a checkpoint that asks you is waiting", () => {
    const asking = { ...ctx, agents: [], attention: [{ id: "k", worktree_id: "x", pane_id: null, level: "attention", message: "check", created_at_ms: 0, viewed_at_ms: null, kind: "checkpoint", url: null, agent_kind: null, resolved_at_ms: null }] } as HomeContext;
    expect(spaceState(wt("x"), asking)).toBe("waiting");
    expect(spaceState(wt("x"), { ...ctx, agents: [agent("x", "dead")] })).toBe("exited");
    expect(spaceState(wt("x"), { ...ctx, agents: [agent("x", "done")] })).toBe("done");
    expect(spaceState(wt("x"), { ...ctx, agents: [{ ...agent("x", "idle"), sleep: "asleep" }] })).toBe("asleep");
    expect(spaceState(wt("x"), ctx)).toBe("none");
  });

  it("counts how many spaces each value would leave, given the other chips", () => {
    const chips = [chip("state", ["waiting"]), chip("repo", ["r1"])];
    const counts = (inp: ReturnType<typeof input>, field: HomeChip["field"], values: string[], negate = false) => values.map(valueCounts(list, inp, field, ctx, negate));
    expect(counts(input(chips), "state", ["waiting", "working", "idle"])).toEqual([1, 1, 0]);
    expect(counts(input(chips), "repo", ["r1", "r2"])).toEqual([1, 0]);
    expect(counts(input([]), "archived", ["no", "yes"])).toEqual([3, 1]);
  });

  it("under is not, counts the spaces that a value would leave: the ones without it", () => {
    expect(valueCounts(list, input([]), "tag", ctx, true)("merged")).toBe(2);
    expect(valueCounts(list, input([]), "tag", ctx, true)("nothing has this")).toBe(3);
    expect(valueCounts(list, input([]), "machine", ctx, true)(LOCAL)).toBe(1);
    const left = (v: string) => filterSpaces(list, input([chip("tag", [v], true)]), ctx).length;
    expect(["merged", "exploring", NONE].map(valueCounts(list, input([]), "tag", ctx, true))).toEqual(["merged", "exploring", NONE].map(left));
  });

  it("offers fixed values for fixed fields, and the values the spaces have for the rest", () => {
    expect(fieldOptions(list, "repo", ctx).map((o) => o.label)).toEqual(["acme", "bolt"]);
    expect(fieldOptions(list, "tag", ctx).map((o) => o.label)).toEqual(["#exploring", "#lr", "#merged", NO_TAG]);
    expect(fieldOptions(list, "machine", ctx).map((o) => o.label)).toEqual(["This Mac", "jimbo"]);
    expect(fieldOptions(list, "state", ctx).map((o) => o.value)).toEqual(["waiting", "working", "exited", "done", "idle", "asleep", "none"]);
    expect(valueLabel("state", "done", list, ctx)).toBe("done, not seen");
    expect(valueLabel("tag", "gone", list, ctx)).toBe("gone");
  });

  it("finds fields and values together as you type, the ones that start with the text first", () => {
    expect(findInFilter("wai", list, ctx)).toEqual([{ field: "state", value: { value: "waiting", label: "waiting" } }]);
    expect(findInFilter("", list, ctx).map((h) => h.field)).toEqual(["state", "agent", "repo", "tag", "machine", "pr", "branch", "active", "archived"]);
    const tag = findInFilter("tag", list, ctx);
    expect(tag[0]).toEqual({ field: "tag", value: null });
    expect(findInFilter("zzz", list, ctx)).toEqual([]);
  });

  it("adds a value to the field's chip, drops it again, and drops an empty chip", () => {
    const one = toggleValue([], "state", "waiting");
    expect(one).toEqual([chip("state", ["waiting"])]);
    const two = toggleValue(one, "state", "working");
    expect(two).toEqual([chip("state", ["waiting", "working"])]);
    expect(toggleValue(toggleValue(two, "state", "waiting"), "state", "working")).toEqual([]);
    expect(setNegate(two, "state", true)[0].negate).toBe(true);
    expect(removeChip([...two, chip("tag", ["x"])], "state")).toEqual([chip("tag", ["x"])]);
    expect(one).toEqual([chip("state", ["waiting"])]);
  });

  it("sorts by created, by name, and by last active", () => {
    expect(ids(sortWorktrees(list, "created", ctx))).toEqual(["c", "a", "b", "jimbo/d"]);
    expect(ids(sortWorktrees(list, "recent", ctx))).toEqual(["a", "b", "jimbo/d", "c"]);
    expect(ids(sortWorktrees([list[1], list[0]], "name", ctx))).toEqual(["a", "b"]);
  });
});

describe("home groups", () => {
  it("groups by state in the order of urgency, and names the group", () => {
    expect(groupSpaces(list.slice(0, 2), "state", ctx).map((g) => [g.key, ids(g.items)])).toEqual([["waiting", ["a"]], ["working", ["b"]]]);
    expect(groupLabel("done", "state")).toBe("Done, not seen");
    expect(groupLabel("#ui", "tag")).toBe("#ui");
  });

  it("puts a space under each of its tags, with no tag last", () => {
    expect(groupSpaces(list, "tag", ctx).map((g) => [g.key, ids(g.items)])).toEqual([["#exploring", ["b"]], ["#lr", ["a"]], ["#merged", ["a"]], [NO_TAG, ["c", "jimbo/d"]]]);
  });

  it("puts this Mac first when grouped by machine, and keeps empty groups when asked", () => {
    expect(groupSpaces(list, "machine", ctx).map((g) => g.key)).toEqual(["This Mac", "jimbo"]);
    expect(groupSpaces([], "state", ctx, allGroupKeys(list, "state", ctx)).map((g) => g.key)).toEqual(["waiting", "working", "exited", "done", "idle", "asleep"]);
    expect(groupSpaces(list, "none", ctx)).toHaveLength(1);
  });

  it("moves a board card from one tag column to another", () => {
    expect(movedTags(["lr", "review"], "#review", "#merged")).toEqual(["lr", "merged"]);
    expect(movedTags([], NO_TAG, "#lr")).toEqual(["lr"]);
    expect(movedTags(["lr", "merged"], "#lr", "#merged")).toEqual(["merged"]);
    expect(movedTags(["lr"], "#lr", NO_TAG)).toEqual([]);
  });
});

describe("home facts from links", () => {
  const link = (patch: Partial<LinkFacts>): LinkFacts => ({ label: "PR", color: "red", text: "#1", facts: [{ text: "open" }], ...patch });

  it("takes the pull request of the current branch, else the newest, and its state", () => {
    expect(prFactOf([link({ text: "#2", facts: [{ text: "merged" }] }), link({ text: "#3", current: true })])).toEqual({ text: "#3", state: "open", color: "red" });
    expect(prFactOf([link({ text: "#2", facts: [{ text: "draft" }] })])?.state).toBe("draft");
    expect(prFactOf([link({ facts: [{ text: "weird" }] })])).toBeNull();
    expect(prFactOf([])).toBeNull();
  });

  it("finds a ticket key, else a ticket a pull request names, and a town", () => {
    expect(ticketOf([link({ tickets: ["ENG-12"] })])).toBe("ENG-12");
    expect(ticketOf([link({ tickets: ["ENG-12"] }), link({ label: "Ticket", key: "ENG-9" })])).toBe("ENG-9");
    expect(ticketOf([link({})])).toBeNull();
    expect(townOf([link({ label: "Town", text: "Nara" })])).toBe("Nara");
  });
});

describe("worktree status", () => {
  const crash = { id: "c", worktree_id: "w", pane_id: "storybook", kind: "crash", level: "attention", message: "storybook exited with code 1", created_at_ms: 0, viewed_at_ms: null, resolved_at_ms: null } as unknown as QueryContext["attention"][number];
  const status = (agents: Partial<AgentPresence>[], w = wt("w")) =>
    worktreeStatus(w, { agents: agents.map((patch, i) => ({ ...agent("w", "idle"), pane_id: `p${i}`, ...patch })) });
  const s = (...states: AgentPresence["state"][]) => status(states.map((state) => ({ state })));
  const running = [{ id: "s", label: "Explore", description: null, state: "working" as const, started_at_ms: 0, updated_at_ms: 0 }];

  it("ranks needs you, dead not seen, working, done, dead seen, idle, no signal", () => {
    expect(s("working", "waiting")).toBe("needs");
    expect(s("working", "dead")).toBe("failed");
    expect(status([{ state: "working" }, { state: "dead", seen: true }])).toBe("working");
    expect(status([{ state: "done" }, { state: "dead", seen: true }])).toBe("done");
    expect(status([{ state: "idle" }, { state: "dead", seen: true }])).toBe("failed");
    expect(s("done", "working")).toBe("working");
    expect(s("idle", "done")).toBe("done");
    expect(s("unknown", "idle")).toBe("idle");
    expect(s("unknown")).toBe("unknown");
  });

  it("shows the sleep icon when every agent sleeps: green when one slept after done, and an awake agent wins", () => {
    expect(status([{ state: "idle", sleep: "asleep" }])).toBe("sleeping");
    expect(status([{ state: "idle", sleep: "asleep" }, { state: "done", sleep: "asleep" }])).toBe("sleeping-done");
    expect(status([{ state: "done", sleep: "waking" }])).toBe("sleeping-done");
    expect(status([{ state: "done", sleep: "asleep" }, { state: "idle" }])).toBe("idle");
    expect(status([{ state: "idle", sleep: "asleep" }, { state: "unknown" }])).toBe("unknown");
  });

  it("counts an agent with a running subagent as working", () => {
    expect(status([{ state: "done", subagents: running }])).toBe("working");
    expect(status([{ state: "idle", subagents: running }, { state: "done" }])).toBe("working");
    expect(status([{ state: "idle", subagents: [{ ...running[0], state: "exited" }] }])).toBe("idle");
  });

  it("ignores a crash of an Action: it is a row signal, not the worktree mark", () => {
    const w = wt("w");
    const withCrash = (agents: AgentPresence[]): QueryContext => ({ ...ctx, agents, attention: [crash] });
    expect(needsAttention(w, withCrash([]))).toBe(true);
    expect(worktreeStatus(w, withCrash([agent("w", "working")]))).toBe("working");
    expect(worktreeStatus(w, withCrash([]))).toBeNull();
  });

  it("draws no mark where nothing runs, where the agent exited, or on an archived worktree", () => {
    expect(s()).toBeNull();
    expect(s("exited")).toBeNull();
    expect(status([{ state: "working" }], wt("w", { archived_at_ms: 1 }))).toBeNull();
  });
});
