import { renderHook } from "@testing-library/react";
import { act } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { aWorktree } from "./test-fixtures";

const setBadgeCount = vi.fn(() => Promise.resolve());
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => ({ setBadgeCount }) }));

const { badgeCount, useDockBadge } = await import("./dockBadge");
const { getState, setState } = await import("./store");

const waiting = (worktree: string) => ({ pane_id: `${worktree}-p`, worktree_id: worktree, kind: "claude" as const, state: "waiting" as const, session_ref: null, authority: "report" as const, updated_at_ms: 0, pid: null, estimated: false, seen: false });

const initial = getState();
beforeEach(() => {
  setState({ ...initial, worktrees: [aWorktree({ id: "a", name: "a" }), aWorktree({ id: "b", name: "b" })], agents: {} });
  setBadgeCount.mockClear();
});

describe("the dock badge", () => {
  it("shows a count and clears at zero", () => {
    expect(badgeCount(2)).toBe(2);
    expect(badgeCount(0)).toBeUndefined();
  });

  it("follows the number of spaces that need you, not the number of agents", () => {
    renderHook(() => useDockBadge());
    expect(setBadgeCount).toHaveBeenLastCalledWith(undefined);
    act(() => setState({ agents: { "a-p": waiting("a"), "a-q": { ...waiting("a"), pane_id: "a-q" }, "b-p": waiting("b") } }));
    expect(setBadgeCount).toHaveBeenLastCalledWith(2);
    act(() => setState({ agents: {} }));
    expect(setBadgeCount).toHaveBeenLastCalledWith(undefined);
  });
});
