import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentPresence, AttentionItem, Worktree } from "./types";

vi.mock("./api", async (importOriginal) => (await import("./test-api")).mockApi(await importOriginal<typeof import("./api")>(), vi.fn(() => Promise.resolve(null))));

const { getState, setState } = await import("./store");
const { WorktreeCard } = await import("./Home");

const wt = { id: "w1", name: "storybook", repo_id: "r1", path: "/src/w1", branch: "feat", head: "abc1234", detached: false, exists: true, archived_at_ms: null, git: null, metadata: { display_name: null, tags: [] } } as unknown as Worktree;
const crash: AttentionItem = { id: "a1", worktree_id: "w1", pane_id: "p9", level: "attention", message: "storybook exited 1", created_at_ms: 1, viewed_at_ms: null, kind: "crash", url: null, agent_kind: null, resolved_at_ms: null };
const asking: AgentPresence = { pane_id: "p1", worktree_id: "w1", kind: "claude", state: "waiting", session_ref: null, authority: "lifecycle", updated_at_ms: 1, pid: null, estimated: false, seen: false };

const initial = getState();
beforeEach(() => setState({ ...initial, loaded: true, worktrees: [wt], agents: {}, attention: [] }));
afterEach(cleanup);

const card = () => document.querySelector(".card");

describe("the amber edge of a worktree card", () => {
  it("does not show for a crash of a pane that is not an agent, such as an Action", () => {
    setState({ attention: [crash] });
    render(<WorktreeCard w={wt} />);
    expect(card()?.classList.contains("card-attention")).toBe(false);
  });

  it("shows when an agent needs you", () => {
    setState({ agents: { p1: asking } });
    render(<WorktreeCard w={wt} />);
    expect(card()?.classList.contains("card-attention")).toBe(true);
  });
});

describe("Home with no search", () => {
  const open = { ...wt, tab_count: 1, last_active_ms: 1 } as Worktree;
  const shut = { ...wt, id: "w2", name: "attic", tab_count: 0, last_active_ms: 1 } as Worktree;

  it("shows what needs you, the open spaces, and the closed ones, in that order", async () => {
    const { Home } = await import("./Home");
    setState({ repos: [{ id: "r1", path: "/src/acme", name: "acme", exists: true, remote_url: null }] as never, worktrees: [open, shut], agents: { p1: asking }, attention: [] });
    render(<Home />);
    const sections = [...document.querySelectorAll(".home-sec")].map((el) => el.id);
    expect(sections.slice(0, 3)).toEqual(["home-since", "home-spaces", "home-reopen"]);
    expect(document.querySelector("#home-since .since-text")?.textContent).toBe("Claude needs you");
    expect([...document.querySelectorAll("#home-spaces .space-line-name")].map((n) => n.textContent)).toEqual(["storybook"]);
    expect([...document.querySelectorAll("#home-reopen .reopen-chip-name")].map((n) => n.textContent)).toEqual(["attic"]);
  });

  it("shows the overview to a person with loose spaces and no repository", async () => {
    const { Home } = await import("./Home");
    setState({ repos: [], worktrees: [{ ...open, repo_id: "loose" } as Worktree], agents: {}, attention: [] });
    render(<Home />);
    expect(document.querySelector("#home-spaces .space-line-name")?.textContent).toBe("storybook");
    expect(document.body.textContent).not.toContain("No repositories yet.");
  });

  it("keeps the mark of the summary while the person searches, and sets it when the person leaves Home", async () => {
    const { Home } = await import("./Home");
    const { act, fireEvent } = await import("@testing-library/react");
    const { setUi } = await import("./store");
    setState({ repos: [{ id: "r1", path: "/src/acme", name: "acme", exists: true, remote_url: null }] as never, worktrees: [open, shut], agents: {}, attention: [], ui: { ...getState().ui, view: "home", homeSeenMs: 5 } });
    render(<Home />);
    fireEvent.change(document.querySelector<HTMLInputElement>(".home-search input")!, { target: { value: "story" } });
    expect(document.querySelector("#home-since")).toBeNull();
    expect(getState().ui.homeSeenMs).toBe(5);
    act(() => setUi({ view: "worktree", activeWorktreeId: "w1" }));
    expect(getState().ui.homeSeenMs).toBeGreaterThan(5);
  });

  it("moves the focus down the rows with the arrow keys", async () => {
    const { Home } = await import("./Home");
    const { fireEvent } = await import("@testing-library/react");
    setState({ repos: [{ id: "r1", path: "/src/acme", name: "acme", exists: true, remote_url: null }] as never, worktrees: [open, shut], agents: {}, attention: [] });
    render(<Home />);
    const search = document.querySelector<HTMLInputElement>(".home-search input")!;
    search.focus();
    fireEvent.keyDown(search, { key: "ArrowDown" });
    expect(document.activeElement?.classList.contains("space-line")).toBe(true);
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(document.activeElement?.classList.contains("reopen-chip")).toBe(true);
  });
});
