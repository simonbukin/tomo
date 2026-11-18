import { describe, expect, it } from "vitest";
import { closedSpaces, isOpenSpace } from "./spaces";
import { aWorktree as worktree } from "./test-fixtures";

describe("open spaces", () => {
  it("are the ones with tabs, and the one on screen while its first tab starts", () => {
    expect(isOpenSpace(worktree({ tab_count: 2 }), null)).toBe(true);
    expect(isOpenSpace(worktree({ id: "w", tab_count: 0 }), null)).toBe(false);
    expect(isOpenSpace(worktree({ id: "w", tab_count: 0 }), "w")).toBe(true);
    expect(isOpenSpace(worktree({ tab_count: 2, archived_at_ms: 5 }), null)).toBe(false);
  });

  it("closed ones to reopen come newest first, without archived or missing ones", () => {
    const list = [
      worktree({ id: "old", tab_count: 0, last_active_ms: 1 }),
      worktree({ id: "new", tab_count: 0, last_active_ms: 9 }),
      worktree({ id: "open", tab_count: 1 }),
      worktree({ id: "gone", tab_count: 0, exists: false }),
      worktree({ id: "archived", tab_count: 0, archived_at_ms: 3 }),
    ];
    expect(closedSpaces(list).map((w) => w.id)).toEqual(["new", "old"]);
  });
});
