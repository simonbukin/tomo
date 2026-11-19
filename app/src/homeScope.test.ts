import { describe, expect, it } from "vitest";
import { BUILTIN_VIEWS, deleteView, homeKey, homeViews, listColumns, newViewId, openView, renameView, saveView, selectedView, suggestedName, toggleProperty, viewCount, viewEdited, viewTitle } from "./homeScope";
import { defaultHome } from "./uiState";
import type { HomeContext } from "./homeQuery";
import type { HomeOptions, HomeView, Worktree } from "./types";

const wt = (id: string, extra: Partial<Worktree> = {}): Worktree => ({
  id, repo_id: "r1", kind: "worktree", path: `/w/${id}`, name: id, branch: null, head: "abc", detached: false, is_main: false, exists: true, git: null,
  metadata: { display_name: null, tags: [] }, last_active_ms: null, first_seen_ms: null, archived_at_ms: null, archiving: false, tab_count: 0, pane_count: 0, ...extra,
});
const ctx: HomeContext = { repos: [{ id: "r1", name: "acme", path: "/r1", exists: true, remote_url: null }], agents: [], attention: [], pulls: {}, machines: ["jimbo"], nowMs: 0 };
const list = [wt("a", { metadata: { display_name: null, tags: ["ui"] } }), wt("b"), wt("jimbo/c")];
const view = (patch: Partial<HomeView>): HomeView => ({ id: "v-x", name: "", chips: [], group: "state", order: "recent", properties: ["repo"], ...patch });
const home = (patch: Partial<HomeOptions> = {}): HomeOptions => ({ ...defaultHome, ...patch });

describe("home views", () => {
  it("starts with All and Needs you, then the saved views", () => {
    const o = home({ views: [view({ id: "v-ui", name: "UI" })] });
    expect(homeViews(o).map((v) => v.id)).toEqual(["all", "needs", "v-ui"]);
    expect(selectedView(home({ view: "gone" })).id).toBe("all");
  });

  it("names a view with no name after its one value", () => {
    expect(viewTitle(view({ chips: [{ field: "repo", negate: false, values: ["r1"] }] }), list, ctx)).toBe("acme");
    expect(viewTitle(view({ chips: [{ field: "tag", negate: false, values: ["ui"] }] }), list, ctx)).toBe("#ui");
    expect(viewTitle(view({ chips: [{ field: "machine", negate: false, values: ["jimbo"] }] }), list, ctx)).toBe("On jimbo");
    expect(viewTitle(view({ chips: [] }), list, ctx)).toBe("Untitled");
    expect(viewTitle(BUILTIN_VIEWS[1], list, ctx)).toBe("Needs you");
  });

  it("loads the chips, grouping, order and properties of a view, and keeps the search and layout", () => {
    const saved = view({ id: "v-ui", chips: [{ field: "tag", negate: false, values: ["ui"] }], group: "tag", order: "name" });
    const o = openView(home({ query: "x", layout: "board", views: [saved] }), "v-ui");
    expect(o).toMatchObject({ view: "v-ui", chips: saved.chips, group: "tag", order: "name", properties: ["repo"], query: "x", layout: "board" });
    expect(viewEdited(o)).toBe(false);
    expect(viewEdited({ ...o, group: "repo" })).toBe(true);
    expect(openView(o, "missing")).toBe(o);
  });

  it("saves the chips and display as a new view and selects it, with an id no view has", () => {
    const o = home({ chips: [{ field: "state", negate: false, values: ["waiting"] }], group: "repo", views: [view({ id: "v-mine" })] });
    const next = saveView(o, " Mine ");
    expect(next.view).toBe("v-mine-2");
    expect(next.views[1]).toEqual({ id: "v-mine-2", name: "Mine", chips: o.chips, group: "repo", order: "recent", properties: o.properties });
    expect(o.views).toHaveLength(1);
    expect(newViewId("!!!", [])).toBe("v-view");
  });

  it("renames and deletes a saved view, and goes back to All when the selected one goes", () => {
    const o = home({ view: "v-x", views: [view({})] });
    expect(renameView(o, "v-x", " New ").views[0].name).toBe("New");
    expect(deleteView(o, "v-x")).toMatchObject({ view: "all", views: [], chips: [] });
    expect(deleteView(home({ views: [view({})] }), "v-x").view).toBe("all");
  });

  it("counts the spaces a view's chips leave", () => {
    expect(viewCount(list, view({ chips: [{ field: "machine", negate: false, values: ["jimbo"] }] }), false, ctx)).toBe(1);
    expect(viewCount([...list, wt("old", { archived_at_ms: 1 })], BUILTIN_VIEWS[0], false, ctx)).toBe(3);
  });

  it("suggests a name from the values of the chips", () => {
    expect(suggestedName([{ field: "tag", negate: false, values: ["ui"] }, { field: "machine", negate: true, values: ["jimbo"] }], list, ctx)).toBe("#ui, not jimbo");
    expect(suggestedName([], list, ctx)).toBe("New view");
  });
});

describe("home keys", () => {
  it("maps the keys of Home", () => {
    expect(["/", "f", "F", "j", "k", "x", "3", "0", "q"].map((k) => homeKey(k, k === "F"))).toEqual([
      { kind: "search" },
      { kind: "filter" },
      { kind: "clear" },
      { kind: "next" },
      { kind: "prev" },
      { kind: "select" },
      { kind: "view", index: 2 },
      null,
      null,
    ]);
    expect(homeKey("J", true)).toBeNull();
  });
});

describe("home columns", () => {
  it("gives each shown property a fixed column, in a fixed order, and the repo none", () => {
    expect(listColumns(["active", "branch", "repo"])).toBe("16px 20px minmax(150px, 1.1fr) minmax(0, 1.3fr) 36px");
    expect(listColumns([])).toBe("16px 20px minmax(150px, 1.1fr)");
  });
});

describe("home properties", () => {
  it("turns a property on or off and keeps the fixed order", () => {
    expect(toggleProperty(["tags", "repo"], "branch")).toEqual(["repo", "branch", "tags"]);
    expect(toggleProperty(["repo", "branch"], "repo")).toEqual(["branch"]);
  });
});
