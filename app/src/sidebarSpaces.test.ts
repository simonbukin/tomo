import { describe, expect, it } from "vitest";
import { sidebarSpaces } from "./actions";
import { getState, setState } from "./store";
import { aWorktree } from "./test-fixtures";

describe("sidebar order of spaces", () => {
  it("lists open spaces only, projects first and loose spaces after, without a pinned duplicate", () => {
    const s = getState();
    setState({
      repos: [{ id: "r1", path: "/r1", name: "acme", exists: true, remote_url: null }],
      worktrees: [
        aWorktree({ id: "a", name: "a", tab_count: 1 }),
        aWorktree({ id: "closed", name: "closed", tab_count: 0 }),
        aWorktree({ id: "old", name: "old", tab_count: 1, archived_at_ms: 4 }),
        aWorktree({ id: "side", name: "side", repo_id: "", kind: "loose", tab_count: 2 }),
      ],
      ui: { ...s.ui, view: "home", lens: "repo", sidebarSort: "name", pinned: ["side"] },
    });
    expect(sidebarSpaces(getState()).map((w) => w.id)).toEqual(["side", "a"]);
  });

  it("lists the spaces of each other machine after this Mac's, in the order of the machines", () => {
    const s = getState();
    const machine = (name: string) => ({ name, target: name, state: "connected" as const, problem: null, host_name: null, version: null });
    setState({
      repos: [
        { id: "r1", path: "/r1", name: "acme", exists: true, remote_url: null },
        { id: "studio/r1", path: "/r1", name: "acme", exists: true, remote_url: null },
      ],
      machines: [machine("studio"), machine("attic")],
      worktrees: [
        aWorktree({ id: "attic/x", name: "x", repo_id: "", kind: "loose", tab_count: 1 }),
        aWorktree({ id: "studio/side", name: "side", repo_id: "", kind: "loose", tab_count: 1 }),
        aWorktree({ id: "studio/w", name: "w", repo_id: "studio/r1", tab_count: 1 }),
        aWorktree({ id: "a", name: "a", tab_count: 1 }),
        aWorktree({ id: "here", name: "here", repo_id: "", kind: "loose", tab_count: 1 }),
      ],
      ui: { ...s.ui, view: "home", lens: "repo", sidebarSort: "name", pinned: [] },
    });
    expect(sidebarSpaces(getState()).map((w) => w.id)).toEqual(["a", "here", "studio/w", "studio/side", "attic/x"]);
  });
});
