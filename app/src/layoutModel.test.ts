import { describe, expect, it } from "vitest";
import { insertionSide, leafIds, reorder, reorderTabs, shownPane } from "./layoutModel";
import type { LayoutNode, Tab } from "./types";

const leaf = (pane_id: string): LayoutNode => ({ type: "leaf", pane_id });
const split = (id: string, direction: "horizontal" | "vertical", first: LayoutNode, second: LayoutNode): LayoutNode => ({ type: "split", id, direction, ratio: 0.5, first, second });

describe("reorder", () => {
  it("moves one id and clamps the position", () => {
    expect(reorder(["a", "b", "c", "d"], "c", 1)).toEqual(["a", "c", "b", "d"]);
    expect(reorder(["a", "b", "c", "d"], "a", 99)).toEqual(["b", "c", "d", "a"]);
    expect(reorder(["a", "b", "c", "d"], "d", -3)).toEqual(["d", "a", "b", "c"]);
    expect(reorder(["a", "b"], "x", 0)).toEqual(["a", "b"]);
  });
  it("renumbers tab positions", () => {
    const tabs = ["Claude", "shell", "App", "Storybook"].map((title, i) => ({ id: title, title, position: i * 10, worktree_id: "w", layout: leaf(title), active_pane_id: title, is_active: i === 0, pinned: false }) satisfies Tab);
    const next = reorderTabs(tabs, "App", 1);
    expect(next.map((t) => t.title)).toEqual(["Claude", "App", "shell", "Storybook"]);
    expect(next.map((t) => t.position)).toEqual([0, 1, 2, 3]);
    expect(tabs[2].position).toBe(20);
  });
});

describe("insertionSide", () => {
  it("shows the line after a tab to the right and before a tab to the left", () => {
    expect(insertionSide(0, 3)).toBe("after");
    expect(insertionSide(3, 1)).toBe("before");
    expect(insertionSide(2, 2)).toBeNull();
    expect(insertionSide(-1, 2)).toBeNull();
  });
});

describe("shownPane", () => {
  const tree = split("s1", "horizontal", leaf("a"), split("s2", "vertical", leaf("b"), leaf("c")));
  it("shows the focused leaf of an old tree, or its first leaf", () => {
    expect(shownPane({ layout: tree, active_pane_id: "c" })).toBe("c");
    expect(shownPane({ layout: tree, active_pane_id: null })).toBe("a");
    expect(shownPane({ layout: tree, active_pane_id: "gone" })).toBe("a");
    expect(leafIds(tree)).toEqual(["a", "b", "c"]);
  });
  it("shows the one leaf of a tab", () => {
    expect(shownPane({ layout: leaf("a"), active_pane_id: "a" })).toBe("a");
  });
});
