import { describe, expect, it, vi } from "vitest";
import { insightEvent, menuItemName, trackedMenu, uiEvents } from "./insights";
import { defaultUi } from "./uiState";
import type { MenuItem } from "./components/ui";

describe("insight events", () => {
  it("keep short words as props and drop a path or a long text", () => {
    const e = insightEvent("command.ran", { command: "new_tab", via: "/Users/me/code" }, 5);
    expect(e).toEqual({ at_ms: 5, name: "command.ran", source: "app", props: { command: "new_tab" } });
    expect(insightEvent("inspector.section", { section: "git", open: false }, 1).props).toEqual({ section: "git", open: false });
  });

  it("name a view change and each setting change, never an id", () => {
    const next = { ...defaultUi, view: "settings", rightMode: "closed" as const, activeWorktreeId: "w9", home: { ...defaultUi.home, group: "repo" as const } };
    expect(uiEvents(defaultUi, next, 5).map((e) => [e.name, e.props])).toEqual([
      ["view.opened", { view: "settings" }],
      ["ui.changed", { key: "rightMode", value: "closed" }],
      ["ui.changed", { key: "home.group", value: "repo" }],
    ]);
  });
});

describe("a tracked menu", () => {
  it("still runs each item, and keeps separators and submenus", () => {
    const copy = vi.fn();
    const zed = vi.fn();
    const items: MenuItem[] = [{ label: "Copy", run: copy }, { separator: true }, { label: "Open in", submenu: [{ label: "Zed", run: zed }] }];
    const tracked = trackedMenu("terminal", items, []);
    const [first, sep, open] = tracked as [Extract<MenuItem, { label: string }>, MenuItem, Extract<MenuItem, { label: string }>];
    first.run?.();
    open.submenu?.[0] && (open.submenu[0] as { run?: () => void }).run?.();
    expect(copy).toHaveBeenCalledOnce();
    expect(zed).toHaveBeenCalledOnce();
    expect(sep).toEqual({ separator: true });
  });
});

describe("a menu item's recorded name", () => {
  it("is its label, unless the label can name the person's work", () => {
    expect(menuItemName("Open in Zed", ["acme"])).toBe("Open in Zed");
    expect(menuItemName("Copy #412", [])).toBe("other");
    expect(menuItemName("Move to tab 3", [])).toBe("other");
    expect(menuItemName("Open acme", ["acme"])).toBe("other");
  });
});
