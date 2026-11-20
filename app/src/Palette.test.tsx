import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Palette } from "./Palette";
import { worktreeMenu } from "./menus";
import { getState, setState } from "./store";
import type { Repo, Worktree } from "./types";

const worktree = { id: "w1", name: "aogashima", repo_id: "r1", path: "/src/aogashima", branch: "feat/x", exists: true, archived_at_ms: null, archiving: false, is_main: false, metadata: { state: null, tags: [], project: null, display_name: null } } as unknown as Worktree;
const repo = { id: "r1", name: "tomo", path: "/src/tomo" } as unknown as Repo;
const initial = getState();

const optionLabels = () => screen.queryAllByRole("option").map((o) => o.querySelector(".palette-label")?.textContent);
const groupHeads = () => [...document.querySelectorAll(".palette-group")].map((g) => g.firstElementChild?.textContent);
const crumbs = () => [...document.querySelectorAll(".palette-crumb-name")].map((c) => c.textContent);

async function openPalette() {
  const user = userEvent.setup();
  render(<Palette />);
  act(() => setState({ paletteOpen: true }));
  const input = await screen.findByRole("textbox", { name: "Search commands" });
  return { user, input };
}

beforeEach(() => setState({ ...initial, loaded: true, worktrees: [worktree], repos: [repo], ui: { ...initial.ui, paletteRecent: [] } }));
afterEach(cleanup);

describe("palette actions", () => {
  it("Right opens a space's actions, the same list as its menu, and Left goes back", async () => {
    const { user, input } = await openPalette();
    await user.type(input, "aoga");
    expect(optionLabels()[0]).toBe("aogashima");

    await user.keyboard("{ArrowRight}");
    expect(crumbs()).toEqual(["aogashima"]);
    expect(input).toHaveValue("");
    const menu = worktreeMenu(worktree).flatMap((it) => ("separator" in it || it.disabled ? [] : [it.label]));
    expect(optionLabels()).toEqual(menu);
    expect(optionLabels().slice(0, 3)).toEqual(["Open", "New", "Pin"]);
    expect(screen.getByText("keeps branch")).toBeTruthy();

    await user.keyboard("{ArrowLeft}");
    expect(crumbs()).toEqual([]);
    expect(getState().ui.paletteRecent[0]).toBe("wt:w1");
  });

  it("goes two levels deep into a submenu, and Backspace on an empty query goes back", async () => {
    const { user, input } = await openPalette();
    await user.type(input, "aogashima");
    await user.keyboard("{ArrowRight}");
    await user.type(input, "Copy");
    await user.keyboard("{Enter}");
    expect(crumbs()).toEqual(["aogashima", "Copy"]);
    expect(optionLabels()).toEqual(["Path", "Branch", "Worktree ID"]);
    await user.keyboard("{Backspace}");
    expect(crumbs()).toEqual(["aogashima"]);
  });

  it("New lists the agents, then Terminal, without the menu's one-key picks", async () => {
    const { user, input } = await openPalette();
    await user.type(input, "aogashima");
    await user.keyboard("{ArrowRight}");
    await user.type(input, "New");
    await user.keyboard("{Enter}");
    expect(optionLabels()).toEqual(["Claude Code", "Codex", "OpenCode", "Pi", "Terminal"]);
    expect([...document.querySelectorAll(".palette-item .kbd")].map((k) => k.textContent).filter((k) => /^[1-4T]$/.test(k ?? ""))).toEqual([]);
  });

  it("Backspace with text in the query edits the text and stays in the list", async () => {
    const { user, input } = await openPalette();
    await user.type(input, "aogashima");
    await user.keyboard("{ArrowRight}");
    await user.type(input, "op");
    await user.keyboard("{Backspace}");
    expect(input).toHaveValue("o");
    expect(crumbs()).toEqual(["aogashima"]);
  });

  it("Enter on a space opens it at once", async () => {
    const { user, input } = await openPalette();
    await user.type(input, "aogashima");
    await user.keyboard("{Enter}");
    expect(getState().paletteOpen).toBe(false);
    expect(getState().ui.activeWorktreeId).toBe("w1");
    expect(getState().ui.view).toBe("worktree");
  });
});

describe("palette, just opened", () => {
  it("is never blank: with nothing used yet, Recent lists the spaces active last", async () => {
    await openPalette();
    expect(groupHeads()).toEqual(["Recent"]);
    expect(optionLabels()).toEqual(["aogashima"]);
  });
});

describe("palette at closed spaces", () => {
  const closed = { ...worktree, id: "w2", name: "kumejima", tab_count: 0, last_active_ms: 2 } as unknown as Worktree;
  const open = { ...worktree, tab_count: 1 } as unknown as Worktree;
  const archived = { ...worktree, id: "w3", name: "hachijo", tab_count: 0, archived_at_ms: 5 } as unknown as Worktree;
  const openAtClosed = async (worktrees: Worktree[]) => {
    const user = userEvent.setup();
    act(() => setState({ worktrees }));
    render(<Palette />);
    act(() => setState({ paletteOpen: { closedOn: null } }));
    const input = await screen.findByRole("textbox", { name: "Search commands" });
    return { user, input };
  };

  it("lists only the closed spaces under one crumb, and Enter opens one again", async () => {
    const { user, input } = await openAtClosed([open, closed, archived]);
    expect(crumbs()).toEqual(["Closed spaces"]);
    expect(optionLabels()).toEqual(["kumejima"]);
    await user.type(input, "{Enter}");
    expect(getState().paletteOpen).toBe(false);
    expect(getState().ui.activeWorktreeId).toBe("w2");
  });

  it("says why the list is empty", async () => {
    await openAtClosed([open]);
    expect(screen.getByText("No closed spaces. A space closes when its last tab does.")).toBeInTheDocument();
  });
});
