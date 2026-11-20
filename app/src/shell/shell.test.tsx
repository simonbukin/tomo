import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getState, setState } from "../store";
import type { AgentPresence, AttentionItem, Repo, Worktree } from "../types";
import { defaultUi } from "../uiState";

vi.mock("../api", async (importOriginal) => ({ ...(await importOriginal<typeof import("../api")>()), rpc: vi.fn(() => Promise.resolve(null)) }));

const { LeftRail } = await import("./LeftRail");
const { RightRail } = await import("./RightRail");
const { CenterHead, SidebarHead, WindowToggles } = await import("./TopStrip");

const repo = { id: "r1", name: "acme", path: "/src/acme", exists: true, remote_url: null } as Repo;
const wt = (id: string, name: string): Worktree => ({ id, name, repo_id: "r1", path: `/src/${name}`, branch: `feat/${name}`, head: "abc1234", detached: false, exists: true, archived_at_ms: null, archiving: false, kind: "worktree", tab_count: 1, is_main: false, git: null, metadata: { state: null, tags: [], project: null, display_name: null } }) as unknown as Worktree;
const waiting = { id: "a1", kind: "claude", state: "waiting", worktree_id: "w1", pane_id: "p1", updated_at_ms: 1 } as unknown as AgentPresence;
const crash = { id: "c1", kind: "crash", worktree_id: "w2", message: "Storybook crashed", created_at_ms: 1, resolved_at_ms: null, viewed_at_ms: null } as unknown as AttentionItem;

const initial = getState();
beforeEach(() =>
  setState({
    ...initial,
    loaded: true,
    repos: [repo],
    worktrees: [wt("w1", "aogashima"), wt("w2", "setagaya"), wt("w3", "kamakura")],
    agents: { a1: waiting },
    attention: [crash],
    ui: { ...defaultUi, view: "worktree", activeWorktreeId: "w3" },
  }),
);
afterEach(cleanup);

describe("minimal left rail", () => {
  it("badges a tile with its state and names it in words, leaves an Action crash off the tile, and puts a space that needs you first", () => {
    render(<LeftRail />);
    const needs = screen.getByRole("button", { name: "aogashima, needs you" });
    expect(needs.querySelector('[data-mark="needs"]')).not.toBeNull();
    const crashed = screen.getByRole("button", { name: "setagaya" });
    expect(crashed.querySelector(".space-avatar-badge")).toBeNull();
    expect(screen.getByRole("button", { name: "kamakura" })).toHaveAttribute("aria-current", "page");
    expect(screen.queryByRole("button", { name: /^Activity/ })).toBeNull();
    expect(screen.getAllByRole("button").find((b) => b.classList.contains("rail-wt"))).toBe(needs);
    expect(screen.getByRole("button", { name: "Home" })).toBeInTheDocument();
  });
});

describe("minimal left rail foot", () => {
  it("stacks New, help and settings inside the rail", () => {
    const { container } = render(<LeftRail />);
    expect([...container.querySelectorAll(".rail-foot button")].map((b) => b.getAttribute("aria-label"))).toEqual(["New", "Keyboard shortcuts", "Settings"]);
  });
});

describe("minimal right rail", () => {
  it("has one icon per section, a dot and its line when the section has news, and opens the panel at that section", async () => {
    const dirty = { ...wt("w3", "kamakura"), git: { dirty: true, files_changed: 2, untracked: 1, conflicts: 0 } } as unknown as Worktree;
    setState({ ui: { ...getState().ui, closedSections: ["changes", "processes"] } });
    render(<RightRail worktree={dirty} />);
    expect(screen.getAllByRole("button").map((b) => b.getAttribute("aria-label"))).toEqual(["Git", "Pull request", "Ports", "Changed files: 3 files changed", "Processes", "Sessions"]);
    expect(document.querySelectorAll(".rail-news")).toHaveLength(1);
    await userEvent.setup().click(screen.getByRole("button", { name: "Changed files: 3 files changed" }));
    expect(getState().ui).toMatchObject({ rightMode: "open", rightSection: "changes", closedSections: ["processes"] });
  });
});

describe("column heads", () => {
  it("goes Home from the mark, and the sidebar head holds no toggle of its own", async () => {
    const user = userEvent.setup();
    render(<SidebarHead />);
    await user.click(screen.getByRole("button", { name: "Home" }));
    expect(getState().ui.view).toBe("home");
    expect(screen.queryByRole("button", { name: "Toggle sidebar" })).toBeNull();
  });

  it("pins one toggle per side to the window in every mode, and the right one only while a space shows", async () => {
    const user = userEvent.setup();
    const modes = ["open", "minimal", "closed"] as const;
    for (const left of modes) {
      const { unmount } = render(<WindowToggles layout={{ left, right: "open", leftCol: 0, rightCol: 0 }} right />);
      expect(screen.getByRole("button", { name: "Toggle sidebar" })).toHaveClass("window-toggle-left");
      expect(screen.getByRole("button", { name: "Toggle right panel" })).toHaveClass("window-toggle-right");
      unmount();
    }
    render(<WindowToggles layout={{ left: "open", right: "closed", leftCol: 280, rightCol: 0 }} right={false} />);
    expect(screen.queryByRole("button", { name: "Toggle right panel" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Toggle sidebar" }));
    expect(getState().ui.leftMode).toBe("minimal");
  });

  it("holds no panel toggle in the center head in any mode", () => {
    setState({ ui: { ...getState().ui, view: "home", leftMode: "closed" } });
    render(<CenterHead worktree={null} layout={{ left: "closed", right: "closed", leftCol: 0, rightCol: 0 }} />);
    expect(screen.getByText("Home")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Toggle/ })).toBeNull();
  });

});
