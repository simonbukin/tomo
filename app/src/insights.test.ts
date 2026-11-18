import { describe, expect, it } from "vitest";
import { clickEvent, commandEvent, uiEvents } from "./insights";
import { defaultUi } from "./uiState";

describe("uiEvents", () => {
  it("names each changed setting with its short value", () => {
    const next = { ...defaultUi, view: "settings", rightMode: "closed" as const, home: { ...defaultUi.home, group: "repo" as const } };
    expect(uiEvents(defaultUi, next, 5)).toEqual([
      { at_ms: 5, kind: "ui", name: "view", detail: "settings" },
      { at_ms: 5, kind: "ui", name: "rightMode", detail: "closed" },
      { at_ms: 5, kind: "ui", name: "home.group", detail: "repo" },
    ]);
  });

  it("leaves out ids, widths, and anything that looks like a path", () => {
    const next = { ...defaultUi, activeWorktreeId: "abc123", leftWidth: 300, rightSection: "/Users/me/x" };
    expect(uiEvents(defaultUi, next, 5)).toEqual([]);
  });
});

describe("clickEvent", () => {
  const build = (html: string) => {
    document.body.innerHTML = html;
    return document.body.querySelector("[data-hit]")!;
  };

  it("names a control by its label and the surface it sits in", () => {
    const hit = build(`<aside class="rightbar"><button aria-label="Open in Zed · ⌘E"><span data-hit>icon</span></button></aside>`);
    expect(clickEvent(hit, 1)).toEqual({ at_ms: 1, kind: "click", name: "Open in Zed", detail: "right-sidebar" });
  });

  it("never uses the text of a control, which can be a branch or a path", () => {
    const hit = build(`<nav class="sidebar"><button data-hit>feat/secret-branch</button></nav>`);
    expect(clickEvent(hit, 1)).toBeNull();
  });

  it("ignores clicks outside any control", () => {
    expect(clickEvent(build(`<div class="home"><p data-hit>text</p></div>`), 1)).toBeNull();
  });

  it("puts a menu above the region under it", () => {
    const hit = build(`<div class="sidebar"><div class="menu-popup"><div role="menuitem" title="Archive" data-hit></div></div></div>`);
    expect(clickEvent(hit, 1)?.detail).toBe("menu");
  });
});

it("a command is its id", () => {
  expect(commandEvent("new_tab", 3)).toEqual({ at_ms: 3, kind: "command", name: "new_tab", detail: null });
});
