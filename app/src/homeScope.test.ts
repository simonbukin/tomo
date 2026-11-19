import { describe, expect, it } from "vitest";
import { ALL, machineSpaces, sameScope, scopeTitle, scopeWorktrees, statusLine, tally, type Tally } from "./homeScope";
import type { AppRow } from "./appsModel";
import type { QueryContext } from "./homeQuery";
import type { AgentPresence, AgentState, HomeScope, Repo, Worktree } from "./types";

const wt = (over: Omit<Partial<Worktree>, "metadata"> & { id: string; metadata?: Partial<Worktree["metadata"]> }): Worktree => ({
  repo_id: "r1",
  kind: "worktree",
  path: `/w/${over.id}`,
  name: over.id,
  branch: null,
  head: "abc1234",
  detached: false,
  is_main: false,
  exists: true,
  git: null,
  last_active_ms: null,
  first_seen_ms: null,
  archived_at_ms: null,
  archiving: false,
  tab_count: 0,
  pane_count: 0,
  ...over,
  metadata: { display_name: null, tags: [], ...over.metadata },
});

const repo = (id: string, over: Partial<Repo> = {}): Repo => ({ id, path: `/r/${id}`, name: id, exists: true, remote_url: null, ...over });

const agent = (worktree_id: string, state: AgentState) =>
  ({ pane_id: `p-${worktree_id}-${state}`, worktree_id, kind: "claude", state, session_ref: null, updated_at_ms: 0, pid: null }) as unknown as AgentPresence;

const ctx = (over: Partial<QueryContext> = {}): QueryContext => ({ repos: [], agents: [], attention: [], ...over });

const app = (worktreeId: string): AppRow => ({ id: `${worktreeId}-app`, worktreeId, paneId: null, label: "web", url: null, port: null, detail: null, source: null });

describe("scopeWorktrees", () => {
  const list = [
    wt({ id: "a", repo_id: "r1", metadata: { tags: ["design"] } }),
    wt({ id: "b", repo_id: "r2", metadata: { tags: [] } }),
    wt({ id: "c", repo_id: "r1" }),
  ];

  it("returns everything for the all scope", () => {
    expect(scopeWorktrees(list, ALL)).toHaveLength(3);
  });

  it("filters by repository", () => {
    expect(scopeWorktrees(list, { kind: "repo", repoId: "r1" }).map((w) => w.id)).toEqual(["a", "c"]);
  });

  it("filters by tag", () => {
    expect(scopeWorktrees(list, { kind: "tag", tag: "design" }).map((w) => w.id)).toEqual(["a"]);
  });
});

describe("sameScope", () => {
  const cases: HomeScope[] = [ALL, { kind: "repo", repoId: "r1" }, { kind: "tag", tag: "design" }];

  it("matches a scope with itself", () => {
    for (const s of cases) expect(sameScope(s, { ...s })).toBe(true);
  });

  it("separates different scopes", () => {
    for (const a of cases) for (const b of cases) if (a !== b) expect(sameScope(a, b)).toBe(false);
  });

  it("separates two scopes of the same kind with different values", () => {
    expect(sameScope({ kind: "repo", repoId: "r1" }, { kind: "repo", repoId: "r2" })).toBe(false);
  });
});

describe("tally", () => {
  it("counts live worktrees, agents, and attention, and takes the newest activity", () => {
    const list = [wt({ id: "a", last_active_ms: 100 }), wt({ id: "b", last_active_ms: 900 }), wt({ id: "old", archived_at_ms: 1, last_active_ms: 5000 })];
    const t = tally(list, ctx({ agents: [agent("a", "working"), agent("b", "waiting")] }));
    expect(t).toEqual({ worktrees: 2, agents: 2, apps: 0, attention: 1, lastActiveMs: 900 });
  });

  it("counts the apps of the worktrees it covers, and no others", () => {
    const list = [wt({ id: "a" }), wt({ id: "gone", archived_at_ms: 1 })];
    const apps = [app("a"), app("a"), app("elsewhere"), app("gone")];
    expect(tally(list, ctx(), apps).apps).toBe(2);
  });

  it("counts no apps when the caller passes none", () => {
    expect(tally([wt({ id: "a" })], ctx()).apps).toBe(0);
  });

  it("ignores an exited agent", () => {
    expect(tally([wt({ id: "a" })], ctx({ agents: [agent("a", "exited")] })).agents).toBe(0);
  });

  it("reports no activity when nothing has run", () => {
    expect(tally([wt({ id: "a" })], ctx()).lastActiveMs).toBeNull();
  });

  it("counts nothing for an empty list", () => {
    expect(tally([], ctx())).toEqual({ worktrees: 0, agents: 0, apps: 0, attention: 0, lastActiveMs: null });
  });
});

describe("statusLine", () => {
  const t = (over: Partial<Tally> = {}): Tally => ({ worktrees: 0, agents: 0, apps: 0, attention: 0, lastActiveMs: null, ...over });

  it("says nothing is active when nothing is", () => {
    expect(statusLine(t())).toBe("Nothing active.");
  });

  it("counts the active worktrees", () => {
    expect(statusLine(t({ worktrees: 4 }))).toBe("4 worktrees active.");
  });

  it("adds the attention count", () => {
    expect(statusLine(t({ worktrees: 4, attention: 2 }))).toBe("4 worktrees active. 2 need your attention.");
  });

  it("keeps the singular right", () => {
    expect(statusLine(t({ worktrees: 1, attention: 1 }))).toBe("1 worktree active. 1 needs your attention.");
  });
});

describe("scopeTitle", () => {
  it("names each scope", () => {
    const repos = [repo("r1", { name: "tomo" })];
    expect(scopeTitle(ALL, repos)).toBe("all work");
    expect(scopeTitle({ kind: "repo", repoId: "r1" }, repos)).toBe("tomo");
    expect(scopeTitle({ kind: "tag", tag: "design" }, repos)).toBe("#design");
  });
});

describe("machineSpaces", () => {
  const studio = { name: "studio", target: "you@studio", state: "connected", problem: null, host_name: null, version: null } as never;

  it("puts this Mac first, then each machine, with only the open spaces of each", () => {
    const list = [wt({ id: "a", tab_count: 1 }), wt({ id: "shut" }), wt({ id: "studio/b", tab_count: 2 }), wt({ id: "gone", tab_count: 1, archived_at_ms: 5 })];
    const groups = machineSpaces(list, [studio], ctx());
    expect(groups.map((g) => [g.machine?.name ?? null, g.open.map((w) => w.id)])).toEqual([[null, ["a"]], ["studio", ["studio/b"]]]);
  });

  it("keeps a machine with no open space, so its state still shows", () => {
    expect(machineSpaces([], [studio], ctx()).map((g) => g.open.length)).toEqual([0, 0]);
  });

  it("puts a space that needs you first, then a failed one, a working one, a finished one, then the most recent", () => {
    const list = ["quiet", "done", "busy", "dead", "asks"].map((id, i) => wt({ id, tab_count: 1, last_active_ms: i }));
    const agents = [agent("done", "done"), agent("busy", "working"), agent("dead", "dead"), agent("asks", "waiting")];
    expect(machineSpaces(list, [], ctx({ agents }))[0].open.map((w) => w.id)).toEqual(["asks", "dead", "busy", "done", "quiet"]);
  });

  it("counts the space on screen as open while its first tab starts", () => {
    expect(machineSpaces([wt({ id: "new" })], [], ctx(), "new")[0].open.map((w) => w.id)).toEqual(["new"]);
  });
});
