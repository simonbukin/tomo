import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentPresence, AttentionItem, Worktree } from "./types";

vi.mock("./api", async (importOriginal) => (await import("./test-api")).mockApi(await importOriginal<typeof import("./api")>(), vi.fn(() => Promise.resolve(null))));

const { getState, setState, setUi } = await import("./store");
const { Home, WorktreeCard } = await import("./Home");
const { defaultUi } = await import("./uiState");

const wt = { id: "w1", name: "storybook", repo_id: "r1", kind: "worktree", path: "/src/w1", branch: "feat", head: "abc1234", detached: false, exists: true, archived_at_ms: null, git: null, metadata: { display_name: null, tags: [] } } as unknown as Worktree;
const crash: AttentionItem = { id: "a1", worktree_id: "w1", pane_id: "p9", level: "attention", message: "storybook exited 1", created_at_ms: 1, viewed_at_ms: null, kind: "crash", url: null, agent_kind: null, resolved_at_ms: null };
const asking: AgentPresence = { pane_id: "p1", worktree_id: "w1", kind: "claude", state: "waiting", session_ref: null, authority: "lifecycle", updated_at_ms: 1, pid: null, estimated: false, seen: false };
const repo = { id: "r1", path: "/src/acme", name: "acme", exists: true, remote_url: null };
const open = { ...wt, tab_count: 1, last_active_ms: 1 } as Worktree;
const shut = { ...wt, id: "w2", name: "attic", branch: "old", tab_count: 0, last_active_ms: 1 } as Worktree;

const initial = getState();
beforeEach(() => setState({ ...initial, loaded: true, repos: [repo] as never, worktrees: [wt], agents: {}, attention: [], selection: new Set(), ui: { ...defaultUi, view: "home" } }));
afterEach(cleanup);

const rowNames = () => [...document.querySelectorAll(".home-row .home-row-title")].map((n) => n.textContent);
const press = (key: string, init: KeyboardEventInit = {}) => act(() => void window.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, ...init })));

describe("the waiting edge of a board card", () => {
  it("does not show for a crash of a pane that is not an agent, such as an Action", () => {
    setState({ attention: [crash] });
    render(<WorktreeCard w={wt} />);
    expect(document.querySelector(".home-card")?.hasAttribute("data-needs")).toBe(false);
  });

  it("shows when an agent needs you", () => {
    setState({ agents: { p1: asking } });
    render(<WorktreeCard w={wt} />);
    expect(document.querySelector(".home-card")?.hasAttribute("data-needs")).toBe(true);
  });
});

describe("Home", () => {
  it("shows what happened since you left on the All view, then the spaces in groups, then the closed ones", () => {
    setState({ worktrees: [open, shut], agents: { p1: asking } });
    render(<Home />);
    expect([...document.querySelectorAll(".home-sec")].map((el) => el.id)).toEqual(["home-since", "home-reviews", "home-reopen"]);
    expect(document.querySelector("#home-since .since-text")?.textContent).toBe("Claude needs you");
    expect([...document.querySelectorAll(".home-group-name")].map((n) => n.textContent)).toEqual(["Waiting", "No agent"]);
    expect(rowNames()).toEqual(["storybook", "attic"]);
    expect([...document.querySelectorAll("#home-reopen .reopen-chip-name")].map((n) => n.textContent)).toEqual(["attic"]);
  });

  it("shows the spaces to a person with loose spaces and no repository", () => {
    setState({ repos: [], worktrees: [{ ...open, repo_id: "", kind: "loose" } as Worktree] });
    render(<Home />);
    expect(rowNames()).toEqual(["storybook"]);
    expect(document.body.textContent).not.toContain("No repositories yet.");
  });

  it("counts the spaces of each view, and switches views with the number keys", () => {
    setState({ worktrees: [open, shut], agents: { p1: asking } });
    render(<Home />);
    expect([...document.querySelectorAll(".home-view")].map((t) => t.textContent)).toEqual(["All2", "Needs you1"]);
    press("2");
    expect(getState().ui.home).toMatchObject({ view: "needs", chips: [{ field: "state", negate: false, values: ["waiting", "exited"] }] });
    expect(rowNames()).toEqual(["storybook"]);
    expect(document.querySelector("#home-since")).toBeNull();
  });

  it("builds a chip from F and typed text, reads it as a sentence, and saves it as a view", async () => {
    setState({ worktrees: [open, shut], agents: { p1: asking } });
    render(<Home />);
    press("f");
    const field = await screen.findByLabelText("Filter");
    fireEvent.change(field, { target: { value: "wai" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(getState().ui.home.chips).toEqual([{ field: "state", negate: false, values: ["waiting"] }]);
    expect(screen.getByRole("option", { name: /waiting/ }).getAttribute("aria-selected")).toBe("true");
    act(() => void fireEvent.keyDown(document.activeElement!, { key: "Escape" }));
    expect(document.querySelector(".home-chip")?.textContent).toBe("Agent stateiswaiting");
    expect(document.querySelector(".home-count")?.textContent).toBe("1 of 2");
    fireEvent.click(screen.getByRole("button", { name: /Agent state is, switch/ }));
    expect(getState().ui.home.chips[0].negate).toBe(true);
    expect(rowNames()).toEqual(["attic"]);
    fireEvent.click(screen.getByRole("button", { name: "Save as view" }));
    const name = screen.getByLabelText("View name") as HTMLInputElement;
    fireEvent.change(name, { target: { value: "Quiet" } });
    fireEvent.keyDown(name, { key: "Enter" });
    expect(getState().ui.home.views.map((v) => v.name)).toEqual(["Quiet"]);
    expect(document.querySelector(".home-view-on")?.textContent).toBe("Quiet1");
    press("F", { shiftKey: true });
    expect(getState().ui.home.chips).toEqual([]);
  });

  it("keeps the mark of the summary while the person searches, and sets it when the person leaves Home", () => {
    setState({ worktrees: [open, shut], ui: { ...getState().ui, homeSeenMs: 5 } });
    render(<Home />);
    press("/");
    fireEvent.change(screen.getByLabelText("Search spaces"), { target: { value: "story" } });
    expect(document.querySelector("#home-since")).toBeNull();
    expect(rowNames()).toEqual(["storybook"]);
    expect(getState().ui.homeSeenMs).toBe(5);
    act(() => setUi({ view: "worktree", activeWorktreeId: "w1" }));
    expect(getState().ui.homeSeenMs).toBeGreaterThan(5);
  });

  it("moves down the rows with J and K, and selects a row with X", () => {
    setState({ worktrees: [open, shut] });
    render(<Home />);
    expect(rowNames()).toEqual(["attic", "storybook"]);
    press("j");
    expect(document.activeElement?.getAttribute("data-id")).toBe("w2");
    press("j");
    expect(document.activeElement?.getAttribute("data-id")).toBe("w1");
    press("k");
    expect(document.activeElement?.getAttribute("data-id")).toBe("w2");
    press("x");
    expect([...getState().selection]).toEqual(["w2"]);
    expect(screen.getByRole("toolbar", { name: "Selected spaces" }).textContent).toContain("1 selected");
    press("Escape");
    expect(getState().selection.size).toBe(0);
  });

  it("folds a group from its head", () => {
    setState({ worktrees: [open, shut], agents: { p1: asking } });
    render(<Home />);
    fireEvent.click(screen.getByRole("button", { name: /Waiting/ }));
    expect(getState().ui.home.collapsed).toEqual(["state:waiting"]);
    expect(document.querySelector(".home-group[data-folded]")).toBeTruthy();
  });

  it("says archived once, beside the name, and shows the branch alone", () => {
    const gone = { ...shut, archived_at_ms: 2 } as Worktree;
    setState({ worktrees: [open, gone], ui: { ...getState().ui, home: { ...defaultUi.home, showArchived: true } } });
    render(<Home />);
    const row = document.querySelector('.home-row[data-id="w2"]')!;
    expect(row.querySelector(".home-row-name")?.textContent).toBe("atticacmearchived");
    expect(row.querySelector(".home-row-branch")?.textContent).toBe("old");
    cleanup();
    render(<WorktreeCard w={gone} />);
    expect(document.querySelector(".home-card-sub")?.textContent).not.toContain("·");
    expect(document.querySelector(".home-card-branch")?.textContent).toBe("old");
  });

  it("shows the board with a column for each group", () => {
    setState({ worktrees: [open, shut], ui: { ...getState().ui, home: { ...defaultUi.home, layout: "board", group: "tag" } } });
    render(<Home />);
    expect([...document.querySelectorAll(".home-col-head .home-group-name")].map((n) => n.textContent)).toEqual(["no tag"]);
    expect(document.querySelectorAll(".home-card")).toHaveLength(2);
  });
});
