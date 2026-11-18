import { describe, expect, it } from "vitest";
import { avatarHue, avatarLetter, closedSpaces, isLooseGroup, isOpenSpace, looseGroup, machineOf, spaceStatus, tabLabel } from "./spaces";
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

describe("a tab's label", () => {
  const pane = { user_title: null, title: "zsh", agent: null, cwd: "/code/blog" };
  it("is the name the person gave the tab", () => {
    expect(tabLabel({ title: "deploy" }, pane)).toBe("deploy");
  });
  it("is what runs in the tab when it still has the daemon's name", () => {
    expect(tabLabel({ title: "Tab 2" }, pane)).toBe("zsh");
    expect(tabLabel({ title: "Tab 2" }, { ...pane, user_title: "logs" })).toBe("logs");
    expect(tabLabel({ title: "Tab 2" }, { ...pane, agent: { kind: "claude", state: "working" } as never })).toBe("claude");
    expect(tabLabel({ title: "Tab 2" }, { ...pane, title: "" })).toBe("blog");
    expect(tabLabel({ title: "Tab 2" }, undefined)).toBe("Tab 2");
  });
});

describe("a space's avatar", () => {
  it("shows the first letter or digit of the name", () => {
    expect(avatarLetter("blog redesign")).toBe("B");
    expect(avatarLetter("~/code")).toBe("C");
    expect(avatarLetter("2025 taxes")).toBe("2");
    expect(avatarLetter("ünicode")).toBe("Ü");
    expect(avatarLetter("--")).toBe("·");
  });
  it("keeps one hue from 1 to 8 for an id", () => {
    const hues = ["a", "b", "c", "dotfiles", "83e941b72a98"].map(avatarHue);
    expect(hues.every((h) => h >= 1 && h <= 8)).toBe(true);
    expect(avatarHue("83e941b72a98")).toBe(avatarHue("83e941b72a98"));
    expect(new Set(["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"].map(avatarHue)).size).toBeGreaterThan(3);
  });
});

describe("the status of the space on screen", () => {
  it("names the branch and counts the agents that run in it", () => {
    const agent = (worktree_id: string, state: string) => ({ worktree_id, state }) as never;
    const w = worktree({ id: "w", branch: "feat/x", git: null });
    expect(spaceStatus(w, [agent("w", "working"), agent("w", "exited"), agent("other", "idle")])).toEqual({ branch: "feat/x", agents: 1 });
    expect(spaceStatus(worktree({ id: "s", branch: null, git: null, kind: "loose" }), [])).toEqual({ branch: null, agents: 0 });
  });
});

describe("machines", () => {
  it("an id names its machine before the slash; a bare id is this Mac", () => {
    expect(machineOf("studio/83e9")).toBe("studio");
    expect(machineOf("83e9")).toBeNull();
  });

  it("each machine has its own group of loose spaces", () => {
    expect(looseGroup(null)).not.toBe(looseGroup("studio"));
    expect([looseGroup(null), looseGroup("studio")].every(isLooseGroup)).toBe(true);
    expect(isLooseGroup("r1")).toBe(false);
  });
});
