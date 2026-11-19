import { DndContext } from "@dnd-kit/core";
import { SortableContext } from "@dnd-kit/sortable";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Profiler } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentPresence, Worktree } from "./types";

vi.mock("./api", async (importOriginal) => ({ ...(await importOriginal<typeof import("./api")>()), rpc: vi.fn(() => Promise.resolve(null)) }));

const { Sidebar, WorktreeRow } = await import("./Sidebar");
const { renameInPlace } = await import("./sidebarActions");
const { worktreeMenu } = await import("./menus");
const { setPinned } = await import("./actions");
const { getState, setState } = await import("./store");
const { WorktreePreview } = await import("./WorktreePreview");
const { LeftRail } = await import("./shell/LeftRail");
const { rpc } = await import("./api");

const nodeFsWithoutNodeTypes = "node:fs";
const { readFileSync } = await import(/* @vite-ignore */ nodeFsWithoutNodeTypes);
const rowCss: string = readFileSync("src/WorktreeRow.css", "utf8");
const tokensCss: string = readFileSync("src/styles/tokens.css", "utf8");

const base = {
  id: "w1",
  repo_id: "r1",
  kind: "worktree",
  path: "/src/kobe",
  name: "kobe",
  branch: "feat/kobe",
  head: "abc1234",
  detached: false,
  is_main: false,
  exists: true,
  git: null,
  metadata: { display_name: null, tags: [] },
  last_active_ms: null,
  first_seen_ms: null,
  archived_at_ms: null,
  archiving: false,
  tab_count: 1,
  pane_count: 1,
} satisfies Worktree;

const worktree = (over: Partial<Worktree> = {}): Worktree => ({ ...base, ...over });

const agent = (paneId: string, state: AgentPresence["state"]): AgentPresence => ({
  pane_id: paneId,
  worktree_id: "w1",
  kind: "claude",
  state,
  session_ref: null,
  authority: "report",
  updated_at_ms: 0,
  pid: null,
  estimated: false,
  seen: false,
});

const initial = getState();
beforeEach(() => setState({ ...initial, loaded: true }));
afterEach(cleanup);

function renderRow(w: Worktree, agents: AgentPresence[] = [], active = false) {
  setState({ worktrees: [w], agents: Object.fromEntries(agents.map((a) => [a.pane_id, a])) });
  return render(
    <DndContext>
      <SortableContext items={[w.id]}>
        <WorktreeRow w={w} active={active} />
      </SortableContext>
    </DndContext>,
  ).container;
}


describe("the row CSS reads tokens only", () => {
  const declarations = [...rowCss.matchAll(/([a-z-]+)\s*:\s*([^;{}]+)/g)].map(([, prop, value]) => ({ prop, value: value.trim() }));
  const TOKEN_ONLY = /^(color|background|background-color|border-color|border-left-color|box-shadow|fill|stroke|font-family|font-size|transition|transition-duration|animation|animation-duration)$/;
  const LITERAL = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|oklch|lab)\(|\b\d+(?:\.\d+)?m?s\b|\b(?:red|green|blue|white|black|gray|grey|orange|yellow|purple|pink)\b/i;

  it("finds the declarations", () => {
    expect(declarations.length).toBeGreaterThan(20);
  });

  it("holds no color, no typeface, and no duration", () => {
    for (const { prop, value } of declarations) {
      if (TOKEN_ONLY.test(prop)) expect(value, `${prop}: ${value}`).toMatch(/var\(--/);
      expect(value, `${prop}: ${value}`).not.toMatch(LITERAL);
    }
  });

  it("reads tokens that the theme defines, so a theme change restyles the row", () => {
    const used = [...new Set([...rowCss.matchAll(/var\((--[a-z0-9-]+)\)/g)].map((m) => m[1]))];
    expect(used.length).toBeGreaterThan(0);
    for (const token of used) expect(tokensCss, token).toContain(`${token}:`);
  });
});


const rowNames = (c: HTMLElement) => [...c.querySelectorAll(".sidebar-scroll .wt-name-text")].map((n) => n.textContent);
const inboxNames = (c: HTMLElement) => [...c.querySelectorAll(".inbox-group .wt-name-text")].map((n) => n.textContent);
const groupLabels = (c: HTMLElement) => [...c.querySelectorAll(".group-head .group-label")].map((n) => n.textContent);
const stateOf = (c: HTMLElement) => ({ mark: c.querySelector(".wt-glyph .state")?.getAttribute("data-mark") ?? null, word: c.querySelector(".state-word")?.textContent ?? null });

describe("the space row", () => {
  it("shows the tile, the name, and the repository and branch under it, with no agent or app lines", () => {
    setState({ repos: [{ id: "r1", path: "/src", name: "src", exists: true, remote_url: null }] });
    const row = renderRow(worktree(), [agent("p1", "working"), { ...agent("p2", "idle"), kind: "codex" }]).querySelector(".wt-row")!;
    expect(row.firstElementChild).toHaveClass("space-avatar");
    expect(row.querySelector(".wt-name-text")).toHaveTextContent("kobe");
    expect(row.querySelector(".wt-repo")).toHaveTextContent("src");
    expect(row.querySelector(".wt-branch")).toHaveTextContent("feat/kobe");
    expect(row.querySelectorAll(".wt-agents .wt-agent")).toHaveLength(2);
    expect(row.querySelector(".wt-l, .wt-group")).toBeNull();
  });

  it("puts the most urgent glyph in the state column, with the run time, waiting or exited under it", () => {
    const now = Date.now();
    expect(stateOf(renderRow(worktree(), [{ ...agent("p1", "working"), updated_at_ms: now - 4 * 60_000 }, agent("p2", "idle")]))).toEqual({ mark: "working", word: "4m" });
    cleanup();
    expect(stateOf(renderRow(worktree(), [agent("p1", "working"), agent("p2", "waiting")]))).toEqual({ mark: "needs", word: "waiting" });
    cleanup();
    expect(stateOf(renderRow(worktree(), [agent("p1", "dead")]))).toEqual({ mark: "failed", word: "exited" });
  });

  it("says the diff of a quiet space with changes, else its age", () => {
    const git = { insertions: 354, deletions: 51 } as Worktree["git"];
    expect(stateOf(renderRow(worktree({ git }), [agent("p1", "idle")])).word).toBe("+354 −51");
    cleanup();
    expect(stateOf(renderRow(worktree({ last_active_ms: Date.now() - 26 * 3_600_000 }), [agent("p1", "idle")]))).toEqual({ mark: "idle", word: "1d" });
  });

  it("shows a failed operation under the name with Retry in the state column, and Esc clears it", () => {
    setState({ rowErrors: { w1: { op: "archive", message: "uncommitted changes" } } });
    const row = renderRow(worktree()).querySelector(".wt-row")!;
    expect(row).toHaveClass("wt-error");
    expect(row.querySelector(".wt-reason")).toHaveTextContent("Archive failed: uncommitted changes");
    expect(row.querySelector(".wt-branch")).toBeNull();
    expect(row.querySelector(".wt-retry")).toHaveTextContent("Retry");
    fireEvent.keyDown(row, { key: "Escape" });
    expect(getState().rowErrors.w1).toBeUndefined();
  });

  it("retries an archive through its confirm, and offers only Dismiss for an operation it cannot redo", () => {
    setState({ rowErrors: { w1: { op: "archive", message: "uncommitted changes" } } });
    const row = renderRow(worktree());
    fireEvent.click(row.querySelector(".wt-retry")!);
    expect(getState().dialog).toMatchObject({ kind: "confirm", title: "Archive kobe?" });
    expect(getState().ui.activeWorktreeId).toBeNull();
    cleanup();
    setState({ dialog: null, rowErrors: { w1: { op: "rename", message: "the name is taken" } } });
    renderRow(worktree());
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(getState().rowErrors.w1).toBeUndefined();
    expect(row).toBeDefined();
  });

  it("renames in place: Return keeps the name, Esc drops it", () => {
    vi.mocked(rpc).mockClear();
    const row = renderRow(worktree());
    fireEvent.doubleClick(row.querySelector(".wt-name")!);
    const field = screen.getByRole("textbox", { name: "Rename kobe" });
    fireEvent.change(field, { target: { value: "osaka" } });
    fireEvent.keyDown(field, { key: "Escape" });
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(vi.mocked(rpc)).not.toHaveBeenCalled();
    act(() => renameInPlace("w1"));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "osaka" } });
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter" });
    expect(vi.mocked(rpc)).toHaveBeenCalledWith("metadata_set", { worktree_id: "w1", patch: { display_name: "osaka" } });
  });

  it("draws a space on a machine that is down with the offline glyph and its age", () => {
    setState({ machines: [{ name: "studio", target: "studio", state: "unreachable", problem: null, host_name: null, version: null }] });
    const row = renderRow(worktree({ id: "studio/w1", last_active_ms: Date.now() - 5 * 60_000 }), [{ ...agent("p1", "working"), worktree_id: "studio/w1" }]);
    expect(row.querySelector(".wt-row")).toHaveClass("wt-offline");
    expect(screen.getByRole("img", { name: "machine offline" })).toBeInTheDocument();
    expect(row.querySelector(".state-word")).toHaveTextContent("5m");
  });

  it("keeps an archived row quiet: no glyph, the archived style, and the branch alone", () => {
    const row = renderRow(worktree({ archived_at_ms: 1 }), [agent("p1", "working")]);
    expect(row.querySelector(".wt-glyph .state")).toHaveAttribute("data-mark", "none");
    expect(row.querySelector(".wt-row")).toHaveClass("wt-archived");
    expect(row.querySelector(".wt-branch")?.textContent).toBe("feat/kobe");
  });

  it("keeps the name it opened with, so an auto-rename while the field is open is not pinned", () => {
    vi.mocked(rpc).mockClear();
    setState({ worktrees: [worktree()] });
    const { container } = render(<Sidebar />);
    fireEvent.doubleClick(container.querySelector(".wt-name")!);
    act(() => setState({ worktrees: [worktree({ name: "kobe-2" })] }));
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter" });
    expect(vi.mocked(rpc)).not.toHaveBeenCalledWith("metadata_set", expect.anything());
  });

  it("says a run time from the start of the turn and moves it on as the minutes pass", () => {
    vi.useFakeTimers({ now: 1_000 * 60_000, toFake: ["Date", "setInterval", "clearInterval"] });
    try {
      const start = Date.now();
      const row = renderRow(worktree(), [{ ...agent("p1", "working"), updated_at_ms: start }]);
      expect(stateOf(row).word).toBe("now");
      act(() => vi.advanceTimersByTime(3 * 60_000));
      act(() => setState({ agents: { p1: { ...agent("p1", "working"), updated_at_ms: Date.now() } } }));
      expect(stateOf(row).word).toBe("3m");
      act(() => vi.advanceTimersByTime(2 * 60_000));
      expect(stateOf(row).word).toBe("5m");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("the sidebar groups", () => {
  const repos = [
    { id: "r1", path: "/src", name: "src", exists: true, remote_url: null },
    { id: "r2", path: "/lab", name: "lab", exists: true, remote_url: null },
  ];
  const machine = { name: "studio", target: "studio", state: "connected" as const, problem: null, host_name: null, version: null, rtt_ms: 11 };

  it("starts with Home, then a head per group: Pinned, then each machine", () => {
    setState({ repos, worktrees: [worktree({ id: "w1", name: "akita" }), worktree({ id: "w2", name: "zama", repo_id: "r2" }), worktree({ id: "studio/w9", name: "remote", repo_id: "", kind: "loose" })], machines: [machine] });
    setPinned("w2", true);
    const { container } = render(<Sidebar />);
    expect(container.querySelector(".side-home")).toHaveTextContent("Home");
    expect(groupLabels(container)).toEqual(["Pinned", "This Mac", "studio"]);
    expect(rowNames(container)).toEqual(["zama", "akita", "remote"]);
    expect([...container.querySelectorAll(".group-value")].map((v) => v.textContent)).toEqual(["", "1", "1", "1"]);
    expect(container.querySelectorAll(".wt-pin")).toHaveLength(1);
    act(() => setPinned("w2", false));
    expect(groupLabels(container)).toEqual(["This Mac", "studio"]);
  });

  it("lets a drag start from the keyboard on a row", () => {
    setState({ repos, worktrees: [worktree({ id: "w1", name: "akita" }), worktree({ id: "w2", name: "zama" })] });
    const { container } = render(<Sidebar />);
    const row = container.querySelector<HTMLElement>('.wt-row[data-flip="w1"]')!;
    fireEvent.keyDown(row, { key: " ", code: "Space" });
    expect(row).toHaveClass("wt-dragging");
    fireEvent.keyDown(row, { key: "Escape", code: "Escape" });
  });

  it("renames a shown row in place, and asks with a dialog when no row shows the space", () => {
    setState({ repos, worktrees: [worktree({ id: "w1", name: "akita" })] });
    const rename = () => {
      const item = worktreeMenu(getState().worktrees[0]).find((i) => "label" in i && i.label === "Rename…");
      if (item && "run" in item) item.run?.();
    };
    const { container } = render(<Sidebar />);
    act(rename);
    expect(screen.getByRole("textbox", { name: "Rename akita" })).toBeInTheDocument();
    expect(getState().dialog).toBeNull();
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Escape" });
    container.querySelector(".sidebar")!.parentElement!.hidden = true;
    expect(renameInPlace("w1")).toBe(false);
    act(rename);
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(getState().dialog).toMatchObject({ kind: "prompt", title: "Display name" });
  });

  it("asks with a dialog to rename a space in the Inbox or in a folded group", () => {
    setState({ repos, worktrees: [worktree({ id: "w1", name: "akita" }), worktree({ id: "w2", name: "zama" })], agents: { p1: { ...agent("p1", "waiting"), worktree_id: "w2" } } });
    render(<Sidebar />);
    expect(renameInPlace("w2")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "This Mac" }));
    expect(renameInPlace("w1")).toBe(false);
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("folds a group from its head and keeps the fold", () => {
    setState({ repos, worktrees: [worktree({ id: "w1", name: "akita" })] });
    const { container } = render(<Sidebar />);
    const toggle = screen.getByRole("button", { name: "This Mac" });
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(toggle);
    expect(getState().ui.foldedGroups).toEqual(["machine:"]);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    expect(getState().ui.foldedGroups).toEqual([]);
    expect(rowNames(container)).toEqual(["akita"]);
  });

  it("says a connected machine with its dot alone, a broken one with its word and its fix, and an empty one in one line", () => {
    const machines = [machine, { ...machine, name: "lab", state: "needs_login" as const }, { ...machine, name: "nas", state: "unreachable" as const }];
    setState({ repos, worktrees: [worktree({ id: "w1", name: "akita" }), worktree({ id: "lab/w2", name: "far" }), worktree({ id: "nas/w3", name: "gone" })], machines });
    const { container } = render(<Sidebar />);
    const heads = [...container.querySelectorAll(".group-head")].map((h) => h.textContent);
    expect(heads).toEqual(["This Mac1", "studio0", "labneeds loginLog in1", "nasunreachable1"]);
    expect(container.querySelector('.machine-status[title^="connected, 11 ms"]')).not.toBeNull();
    expect(container.querySelector(".machine-empty")).toHaveTextContent("No spaces on studio yet. New space");
  });

  it("does not call a machine empty when its spaces are pinned", () => {
    setState({ repos, worktrees: [worktree({ id: "w1", name: "akita" }), worktree({ id: "studio/w9", name: "remote" })], machines: [machine] });
    setPinned("studio/w9", true);
    const { container } = render(<Sidebar />);
    expect(groupLabels(container)).toEqual(["Pinned", "This Mac", "studio"]);
    expect(container.querySelector(".machine-empty")).toBeNull();
  });

  it("shows a space that is selected with a tick box in every state column, and a bar with the count at the foot", () => {
    setState({ repos, worktrees: [worktree({ id: "w1", name: "akita" }), worktree({ id: "w2", name: "zama" })] });
    const { container } = render(<Sidebar />);
    expect(container.querySelector(".wt-check")).toBeNull();
    fireEvent.click(container.querySelector('.wt-row[data-flip="w1"]')!, { metaKey: true });
    expect([...container.querySelectorAll(".wt-check")].map((c) => c.getAttribute("aria-checked"))).toEqual(["true", "false"]);
    expect(screen.getByRole("toolbar", { name: "Selection" })).toHaveTextContent("1 selected");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select zama" }));
    expect(screen.getByRole("toolbar")).toHaveTextContent("2 selected");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("toolbar")).toBeNull();
    expect(container.querySelector(".wt-check")).toBeNull();
  });
});

describe("the Inbox", () => {
  const repo = { id: "r1", path: "/src", name: "src", exists: true, remote_url: null };

  it("shows a space that needs you at the top and not again below, and leaves when nothing needs you", () => {
    setState({ repos: [repo], worktrees: [worktree({ id: "w1", name: "akita" }), worktree({ id: "w2", name: "zama" })], agents: { p1: { ...agent("p1", "waiting"), worktree_id: "w2" } } });
    const { container } = render(<Sidebar />);
    expect(inboxNames(container)).toEqual(["zama"]);
    expect(rowNames(container)).toEqual(["zama", "akita"]);
    expect(container.querySelector(".inbox-group .wt-glyph .state")).toHaveAttribute("title", "claude has a question");
    act(() => setState({ agents: { p1: { ...agent("p1", "working"), worktree_id: "w2" } } }));
    expect(rowNames(container)).toEqual(["akita", "zama"]);
    expect(container.querySelector(".inbox-group")).toBeNull();
  });

  it("dismisses a stale space from its row and all of them with Clear, and stops no process", () => {
    const review = { id: "c1", worktree_id: "w1", pane_id: null, level: "attention", message: "A renamed", created_at_ms: 1, viewed_at_ms: null, kind: "checkpoint", url: null, agent_kind: "claude", resolved_at_ms: null } as const;
    setState({
      repos: [repo],
      worktrees: [worktree({ id: "w1", name: "akita" }), worktree({ id: "w2", name: "zama" }), worktree({ id: "w3", name: "asks" })],
      attention: [review],
      agents: { p2: { ...agent("p2", "dead"), worktree_id: "w2" }, p3: { ...agent("p3", "waiting"), worktree_id: "w3" } },
    });
    vi.mocked(rpc).mockClear();
    const { container } = render(<Sidebar />);
    expect(inboxNames(container)).toEqual(["asks", "zama", "akita"]);
    expect([...container.querySelectorAll(".inbox-group .wt-glyph .state")].map((m) => m.getAttribute("title"))).toEqual(["claude has a question", "claude exited", "claude asks for a review"]);
    expect(container.querySelectorAll(".inbox-group .wt-dismiss")).toHaveLength(2);
    fireEvent.click(container.querySelector('.wt-inbox[data-flip="inbox:w2"] .wt-dismiss')!);
    expect(vi.mocked(rpc).mock.calls).toEqual([["agent_seen", { pane_id: "p2" }]]);
    vi.mocked(rpc).mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(vi.mocked(rpc).mock.calls.map(([call]) => call).sort()).toEqual(["agent_seen", "checkpoint_resolve"]);
    expect(getState().ui.activeWorktreeId).toBeNull();
  });

  it("opens a row with Return or Space, and a key on Dismiss does not open the space", () => {
    setState({ repos: [repo], worktrees: [worktree({ id: "w1", name: "akita" }), worktree({ id: "w2", name: "zama" })], agents: { p2: { ...agent("p2", "dead"), worktree_id: "w2" } } });
    const { container } = render(<Sidebar />);
    const row = container.querySelector<HTMLElement>('.wt-inbox[data-flip="inbox:w2"]')!;
    fireEvent.keyDown(row.querySelector(".wt-dismiss")!, { key: "Enter" });
    expect(getState().ui.activeWorktreeId).toBeNull();
    fireEvent.keyDown(row, { key: " " });
    expect(getState().ui.activeWorktreeId).toBe("w2");
  });

  it("does not show a closed space with an old review or an unseen dead agent", () => {
    const review = { id: "c1", worktree_id: "w1", pane_id: null, level: "attention", message: "A renamed", created_at_ms: 1, viewed_at_ms: null, kind: "checkpoint", url: null, agent_kind: null, resolved_at_ms: null } as const;
    setState({ repos: [repo], worktrees: [worktree({ id: "w1", name: "akita", tab_count: 0 }), worktree({ id: "w2", name: "zama", tab_count: 0 })], attention: [review], agents: { p2: { ...agent("p2", "dead"), worktree_id: "w2" } } });
    const { container } = render(<Sidebar />);
    expect(container.querySelector(".inbox-group")).toBeNull();
  });
});

describe("the hover card", () => {
  it("says who and when, each agent with its state in words, and the git line, with no section titles", () => {
    const now = Date.now();
    const w = worktree({ git: { dirty: true, files_changed: 2, untracked: 0, conflicts: 0, insertions: 5, deletions: 1, ahead: 1, behind: 0, upstream: "origin/feat/kobe" } as Worktree["git"], last_active_ms: now });
    setState({ worktrees: [w], agents: { p1: { ...agent("p1", "working"), updated_at_ms: now - 4 * 60_000 }, p2: { ...agent("p2", "waiting"), kind: "codex" } } });
    const { container } = render(<WorktreePreview w={w} />);
    expect(container.querySelector(".hc-name")).toHaveTextContent("kobe");
    expect(container.querySelector(".hc-place")).toHaveTextContent("feat/kobe");
    const lines = [...container.querySelectorAll(".hc-line")].map((l) => l.textContent);
    expect(lines.slice(0, 2)).toEqual(["claude working4m", expect.stringMatching(/^codex waiting/)]);
    expect(lines[2]).toBe("+5 −12 files↑1");
    expect(container.querySelector(".wt-hover-title, .hc-title-label")).toBeNull();
  });

  it("says a clean branch with no upstream as such, and an archived space before its branch", () => {
    const git = { dirty: false, files_changed: 0, untracked: 0, conflicts: 0, insertions: 0, deletions: 0, ahead: null, behind: null, upstream: null } as Worktree["git"];
    const { container } = render(<WorktreePreview w={worktree({ git })} />);
    expect(container.querySelector(".hc-line")).toHaveTextContent("clean, no upstream");
    cleanup();
    const archived = render(<WorktreePreview w={worktree({ archived_at_ms: 1 })} />).container;
    expect(archived.querySelector(".hc-place")?.textContent).toBe("archived, feat/kobe");
  });

  it("puts a review and a failed operation first, and drops a group with nothing in it", () => {
    setState({
      rowErrors: { w1: { op: "archive", message: "uncommitted changes" } },
      attention: [{ id: "c1", worktree_id: "w1", pane_id: null, level: "attention", message: "ready", created_at_ms: Date.now(), viewed_at_ms: null, kind: "checkpoint", url: null, agent_kind: "claude", resolved_at_ms: null }],
    });
    const { container } = render(<WorktreePreview w={worktree()} />);
    expect([...container.querySelectorAll(".hc-line")].map((l) => l.textContent)).toEqual(["Archive failed: uncommitted changes", "claude asks for a reviewnow"]);
    expect(container.querySelectorAll(".hc-group")).toHaveLength(2);
  });
});

describe("the rail", () => {
  it("does not draw again for a store change that leaves its spaces alone", () => {
    setState({ worktrees: [worktree({ id: "w1", name: "akita" })] });
    const commits = vi.fn();
    render(
      <Profiler id="rail" onRender={commits}>
        <LeftRail />
      </Profiler>,
    );
    expect(screen.getByRole("button", { name: "akita" })).toBeInTheDocument();
    commits.mockClear();
    act(() => setState({ statusMessage: { text: "copied", nonce: 1 } }));
    expect(commits).not.toHaveBeenCalled();
    act(() => setState({ worktrees: [worktree({ id: "w1", name: "zama" })] }));
    expect(screen.getByRole("button", { name: "zama" })).toBeInTheDocument();
  });
});
