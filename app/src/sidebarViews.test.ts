import { describe, expect, it } from "vitest";
import type { HomeContext } from "./homeQuery";
import { deleteSidebarView, openSidebarView, saveSidebarView, sidebarViewEdited, sidebarViewName, sidebarViews } from "./sidebarViews";
import { defaultSidebar } from "./uiState";

const ctx: HomeContext = { repos: [], agents: [], attention: [], pulls: {}, machines: [], nowMs: 0 };

describe("sidebar views", () => {
  it("names an unchanged view by its own name, and a changed one by what it shows", () => {
    expect(sidebarViewName(defaultSidebar, "name", [], ctx)).toBe("All spaces");
    expect(sidebarViewEdited(defaultSidebar, "recent")).toBe(false);
    expect(sidebarViewEdited({ ...defaultSidebar, view: "working" }, "name")).toBe(true);
    expect(sidebarViewName({ ...defaultSidebar, group: "repo" }, "name", [], ctx)).toBe("All spaces by repo");
    expect(sidebarViewName({ ...defaultSidebar, chips: [{ field: "agent", negate: false, values: ["claude"] }] }, "name", [], ctx)).toBe("Claude");
  });

  it("opens a view with its chips, grouping, order and properties, and keeps the switches", () => {
    const next = openSidebarView({ ...defaultSidebar, showMain: false }, "by-state");
    expect(next?.sidebarSort).toBe("recent");
    expect(next?.sidebar).toMatchObject({ view: "by-state", group: "state", properties: ["agents", "status"], showMain: false });
    expect(sidebarViewEdited(next!.sidebar, next!.sidebarSort ?? "name")).toBe(false);
    expect(openSidebarView(defaultSidebar, "gone")).toBeNull();
  });

  it("saves the display as a new view, selects it, and falls back to All spaces when it is deleted", () => {
    const saved = saveSidebarView({ ...defaultSidebar, group: "tag" }, "recent", "Tagged");
    const id = saved.views[0].id;
    expect(saved.view).toBe(id);
    expect(sidebarViews(saved).map((v) => v.name)).toContain("Tagged");
    expect(sidebarViewEdited(saved, "recent")).toBe(false);
    expect(deleteSidebarView(saved, id)).toMatchObject({ view: "all", views: [] });
  });
});
