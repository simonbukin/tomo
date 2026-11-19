import { describe, expect, it } from "vitest";
import { defaultUi, sanitizeUi } from "./uiState";
import type { UiState } from "./types";

describe("sanitizeUi", () => {
  it("falls back to defaults for missing or malformed state", () => {
    expect(sanitizeUi(null, [])).toEqual(defaultUi);
    expect(sanitizeUi("nope", [])).toEqual(defaultUi);
    expect(sanitizeUi([1, 2], [])).toEqual(defaultUi);
  });

  it("keeps a valid arrangement exactly", () => {
    const saved: UiState = {
      ...defaultUi,
      view: "worktree",
      activeWorktreeId: "w1",
      leftMode: "minimal",
      rightMode: "closed",
      leftWidth: 300,
      rightWidth: 420,
      sidebarSort: "manual",
      home: { query: "labor", view: "v-ui", chips: [{ field: "tag", negate: true, values: ["active"] }], group: "repo", order: "name", properties: ["branch", "pr"], layout: "board", showArchived: true, showEmpty: true, views: [{ id: "v-ui", name: "UI", chips: [], group: "tag", order: "created", properties: ["repo"] }], collapsed: ["state:idle"] },
      manualOrder: { "machine:": ["w2", "w1"] },
      pinned: ["w1"],
    };
    expect(sanitizeUi(JSON.parse(JSON.stringify(saved)), ["w1", "w2"])).toEqual(saved);
  });

  it("keeps a time for the summary and drops a bad one", () => {
    expect(sanitizeUi({ homeSeenMs: 1_700_000_000_000 }, []).homeSeenMs).toBe(1_700_000_000_000);
    expect(["soon", -1, Number.NaN, null].map((homeSeenMs) => sanitizeUi({ homeSeenMs }, []).homeSeenMs)).toEqual([null, null, null, null]);
  });

  it("opens Home for a saved view that is gone", () => {
    expect(["activity", "agents", "apps"].map((view) => sanitizeUi({ view }, []).view)).toEqual(["home", "home", "home"]);
    expect(sanitizeUi({ view: "settings" }, []).view).toBe("settings");
  });

  it("turns the repo or tag page of the old Home into a selected view", () => {
    const repo = sanitizeUi({ home: { scope: { kind: "repo", repoId: "r1" } } }, []).home;
    expect(repo.view).toBe("repo-r1");
    expect(repo.views).toEqual([{ id: "repo-r1", name: "", chips: [{ field: "repo", negate: false, values: ["r1"] }], group: "state", order: "recent", properties: defaultUi.home.properties }]);
    expect(repo.chips).toEqual([{ field: "repo", negate: false, values: ["r1"] }]);
    expect(sanitizeUi({ home: { scope: { kind: "tag", tag: "design" } } }, []).home.view).toBe("tag-design");
    expect(sanitizeUi({ home: { scope: { kind: "repo" } } }, []).home).toEqual(defaultUi.home);
    expect(sanitizeUi({ home: { scope: "nope" } }, []).home).toEqual(defaultUi.home);
  });

  it("reads the old filters, sort and view as chips, order and layout", () => {
    const ui = sanitizeUi(
      { home: { scope: { kind: "project", project: "labor" }, filters: [{ kind: "state", value: "merged" }, { kind: "project", value: "" }, { kind: "agent", value: "working" }, { kind: "attention", value: "yes" }], sort: "name", view: "board", group: "repo" } },
      [],
    );
    expect(ui.home).toMatchObject({ view: "tag-labor", order: "name", layout: "board", group: "repo" });
    expect(ui.home.chips).toEqual([{ field: "tag", negate: false, values: ["labor"] }, { field: "state", negate: false, values: ["working", "waiting"] }]);
  });

  it("loads the lens, the folds, and the repository order of the old sidebar without an error, and drops them", () => {
    const ui = sanitizeUi({ lens: "focus", collapsedRepos: ["r1", "machine:studio"], repoOrder: ["r2", "r1"], collapsedSections: ["git"], sidebarSort: "manual" }, []);
    expect(ui).not.toHaveProperty("lens");
    expect(ui).not.toHaveProperty("collapsedRepos");
    expect(ui).not.toHaveProperty("repoOrder");
    expect(ui).not.toHaveProperty("collapsedSections");
    expect(ui.closedSections).toEqual(["processes", "sessions"]);
    expect(ui.sidebarSort).toBe("manual");
  });

  it("keeps the right panel sections that the person closed, and an empty list when they opened them all", () => {
    expect(sanitizeUi({ closedSections: ["git", 4] }, []).closedSections).toEqual(["git"]);
    expect(sanitizeUi({ closedSections: [] }, []).closedSections).toEqual([]);
  });

  it("clamps sidebar widths and rejects non-numbers", () => {
    const ui = sanitizeUi({ leftWidth: 9999, rightWidth: "wide" }, []);
    expect(ui.leftWidth).toBe(480);
    expect(ui.rightWidth).toBe(defaultUi.rightWidth);
    expect(sanitizeUi({ leftWidth: 12.4, rightWidth: Number.NaN }, []).leftWidth).toBe(180);
  });

  it("goes home when the active worktree is not in the snapshot, but keeps its id", () => {
    const ui = sanitizeUi({ view: "worktree", activeWorktreeId: "late" }, ["w1"]);
    expect(ui.view).toBe("home");
    expect(ui.activeWorktreeId).toBe("late");
    expect(sanitizeUi({ view: "worktree", activeWorktreeId: 7 }, []).activeWorktreeId).toBeNull();
    expect(sanitizeUi({ view: "no-such-view" }, []).view).toBe("home");
  });

  it("drops bad Home chips, views, lists, and enum values", () => {
    const ui = sanitizeUi(
      {
        home: { query: 3, chips: [{ field: "priority", values: ["1"] }, { field: "tag", values: ["x", "", 4, "x"] }, { field: "tag", values: ["y"] }, { field: "repo", values: [] }, "junk"], view: "elsewhere", group: "size", order: "size", layout: "grid", properties: ["repo", "nope"], views: [{ id: "all" }, { id: "v-a", name: 3, chips: "x" }, { id: "v-a" }, "junk"] },
        collapsedRepos: ["r1", 2],
        manualOrder: { r1: ["a", null], r2: "b" },
        sidebarSort: "random",
      },
      [],
    );
    expect(ui.home).toEqual({ ...defaultUi.home, chips: [{ field: "tag", negate: false, values: ["x"] }], properties: ["repo"], views: [{ id: "v-a", name: "", chips: [], group: "state", order: "recent", properties: defaultUi.home.properties }] });
    expect(ui.manualOrder).toEqual({ r1: ["a"] });
    expect(ui.sidebarSort).toBe("name");
  });

  it("maps the old open flags onto sidebar modes and drops the flags", () => {
    expect(sanitizeUi({ leftOpen: false, rightOpen: true }, [])).toMatchObject({ leftMode: "closed", rightMode: "open" });
    expect(sanitizeUi({ leftMode: "wide", leftOpen: false }, []).leftMode).toBe("closed");
    expect(sanitizeUi({ leftMode: "minimal", leftOpen: false }, []).leftMode).toBe("minimal");
    expect("leftOpen" in sanitizeUi({ leftOpen: false }, [])).toBe(false);
  });

  it("keeps a known inspector section and drops anything else", () => {
    expect(sanitizeUi({ rightSection: "git" }, []).rightSection).toBe("git");
    expect(sanitizeUi({ rightSection: "terminal" }, []).rightSection).toBeNull();
    expect(sanitizeUi({ rightSection: 3 }, []).rightSection).toBeNull();
    expect(sanitizeUi({}, []).rightSection).toBeNull();
  });

  it("keeps an addon inspector section only while that addon is built in", () => {
    expect(sanitizeUi({ rightSection: "notes" }, [], [], ["notes"]).rightSection).toBe("notes");
    expect(sanitizeUi({ rightSection: "notes" }, []).rightSection).toBeNull();
  });

  it("passes unknown keys through for fields added later", () => {
    expect((sanitizeUi({ futureField: { a: 1 } }, []) as unknown as Record<string, unknown>).futureField).toEqual({ a: 1 });
  });
});

describe("a saved state from the time of mods", () => {
  it("loads, and drops the mod switches, a mod page, and a mod section", () => {
    const ui = sanitizeUi({ view: "mod-agent-board", rightSection: "mod-git-pulse", modsOn: { clock: true } }, []);
    expect([ui.view, ui.rightSection, "modsOn" in ui]).toEqual(["home", null, false]);
  });
});
