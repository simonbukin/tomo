import { describe, expect, it } from "vitest";
import { moveFor, type Scene } from "./movePlan";

const at = (worktreeId: string | null, tabId: string | null, tabIds: string[] = tabId ? [tabId] : []): Scene => ({ view: worktreeId ? "worktree" : "home", worktreeId, tabId, tabIds });

describe("moveFor", () => {
  it("does not move on the first scene, or from a view with no pane", () => {
    expect(moveFor(null, at("a", "t1"), null)).toBeNull();
    expect(moveFor(at(null, null), at("a", "t1"), null)).toBeNull();
  });

  it("drifts to another tab of the space, a new one too", () => {
    expect(moveFor(at("a", "t1", ["t1", "t2"]), at("a", "t2", ["t1", "t2"]), null)).toEqual({ kind: "switchTab", fromId: "t1", toId: "t2" });
    expect(moveFor(at("a", "t1", ["t1"]), at("a", "t3", ["t1", "t3"]), null)?.kind).toBe("switchTab");
  });

  it("drains a closed tab, also the last one", () => {
    expect(moveFor(at("a", "t1", ["t1", "t2"]), at("a", "t2", ["t2"]), null)).toEqual({ kind: "closeTab", fromId: "t1", toId: "t2" });
    expect(moveFor(at("a", "t1", ["t1"]), at("a", null, []), null)?.kind).toBe("closeTab");
  });

  it("drifts to another space, even before its tab is there", () => {
    expect(moveFor(at("a", "t1"), at("b", "t9"), null)).toEqual({ kind: "switchSpace", fromId: "a", toId: "b" });
    expect(moveFor(at("a", "t1"), at("b", null), null)?.kind).toBe("switchSpace");
  });

  it("drains a space only when the person closed it", () => {
    expect(moveFor(at("a", "t1"), at(null, null), "a")).toEqual({ kind: "closeSpace", fromId: "a", toId: null });
    expect(moveFor(at("a", "t1"), at(null, null), null)).toBeNull();
    expect(moveFor(at("a", "t1"), at(null, null), "b")).toBeNull();
  });

  it("stays still when the tab stays", () => {
    expect(moveFor(at("a", "t1", ["t1"]), at("a", "t1", ["t1", "t2"]), null)).toBeNull();
  });
});
