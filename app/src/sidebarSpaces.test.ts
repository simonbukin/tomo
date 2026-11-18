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
});
