import { DndContext } from "@dnd-kit/core";
import { SortableContext } from "@dnd-kit/sortable";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentPresence, Worktree } from "./types";

vi.mock("./api", async (importOriginal) => ({ ...(await importOriginal<typeof import("./api")>()), rpc: vi.fn(() => Promise.resolve(null)) }));

const { Sidebar, WorktreeRow } = await import("./Sidebar");
const { setPinned } = await import("./actions");
const { getState, setState } = await import("./store");
const { WorktreePreview } = await import("./WorktreePreview");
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

const lineTexts = (c: HTMLElement, kind: string) => [...c.querySelectorAll(`.wt-l-${kind} > .wt-l-text`)].map((l) => l.textContent);

describe("the worktree row", () => {
  it("draws a quiet row as the name line and the branch line, with the avatar first and no badge on it", () => {
    const row = renderRow(worktree()).querySelector(".wt-row")!;
    expect(row.firstElementChild?.querySelector(".space-avatar")).not.toBeNull();
    expect(row.querySelector(".space-avatar-badge")).toBeNull();
    expect(row.querySelector(".wt-name")).toHaveTextContent("kobe");
    expect(row.querySelector(".wt-branch")).toHaveTextContent("feat/kobe");
    expect(row.querySelectorAll(".wt-l")).toHaveLength(0);
  });

  it("puts the program icon of an agent in the lead column and its mark in the trail column", () => {
    const row = renderRow(worktree(), [agent("p1", "working")]);
    const line = row.querySelector(".wt-l-agent")!;
    expect(line.querySelector(".wt-l-lead .proc-icon, .wt-l-lead svg")).not.toBeNull();
    expect(line.querySelector(".wt-l-trail .state")).toHaveAttribute("data-mark", "working");
    expect(row.querySelector(".wt-trail .state")).toBeNull();
  });

  it("keeps the line of an idle agent, with its mark in the trail column and none on the name line", () => {
    const row = renderRow(worktree(), [agent("p1", "idle")]);
    expect(row.querySelectorAll(".wt-l-agent")).toHaveLength(1);
    expect(row.querySelector(".wt-l-agent .wt-l-trail .state")).toHaveAttribute("data-mark", "idle");
    expect(row.querySelector(".wt-trail .state")).toBeNull();
  });

  it("folds the quiet subagents of a closed space and shows them all in the open space", () => {
    const subs = [
      { id: "a", label: "Explore", description: "watch the build", state: "working" as const, started_at_ms: 0, updated_at_ms: 0 },
      { id: "b", label: "Plan", description: "plan the fix", state: "exited" as const, started_at_ms: 0, updated_at_ms: 0 },
      { id: "c", label: "general-purpose", description: "asks to run the e2e tests", state: "waiting" as const, started_at_ms: 0, updated_at_ms: 0 },
    ];
    const closed = renderRow(worktree(), [{ ...agent("p1", "working"), subagents: subs }]);
    expect(lineTexts(closed, "agent")).toEqual(["claude2 subagents"]);
    expect(lineTexts(closed, "sub")).toEqual(["asks to run the e2e tests"]);
    cleanup();
    const open = renderRow(worktree(), [{ ...agent("p1", "working"), subagents: subs }], true);
    expect(lineTexts(open, "agent")).toEqual(["claude"]);
    expect(lineTexts(open, "sub")).toEqual(["watch the build", "plan the fix", "asks to run the e2e tests"]);
  });

  it("puts * and a red !2 after the branch, and no ahead or behind", () => {
    const git = { dirty: true, conflicts: 2, ahead: 3, behind: 1 } as unknown as Worktree["git"];
    const branch = renderRow(worktree({ git })).querySelector(".wt-branch")!;
    expect(branch.textContent).toBe("feat/kobe*!2");
    expect(branch.querySelector(".wt-flag-bad")).toHaveTextContent("!2");
    expect(branch.textContent).not.toMatch(/[↑↓]/);
  });

  it("draws a line for a working agent and for an idle one, and no state words", () => {
    const row = renderRow(worktree(), [agent("p1", "working"), { ...agent("p2", "idle"), kind: "codex" }]);
    expect(lineTexts(row, "agent")).toEqual(["claude", "codex"]);
    expect(row).not.toHaveTextContent(/working|idle|done, not seen/);
  });

  it("orders the lines problems, agents, apps", () => {
    setState({ rowErrors: { w1: { op: "rename", message: "the name is taken" } } });
    const row = renderRow(worktree({ exists: false }), [agent("p1", "dead")]);
    expect([...row.querySelectorAll(".wt-l")].map((g) => g.className)).toEqual(["wt-l wt-l-problem", "wt-l wt-l-problem", "wt-l wt-l-agent"]);
    expect(lineTexts(row, "problem")).toEqual(["rename failedthe name is taken", "folder missingnot found on disk"]);
    expect(lineTexts(row, "agent")).toEqual(["claudeexited"]);
  });

  it("dismisses a failed operation on a click, and does not open the worktree", () => {
    setState({ rowErrors: { w1: { op: "archive", message: "a pane still writes to the folder" } } });
    const row = renderRow(worktree());
    fireEvent.click(row.querySelector('.wt-l-problem [role="button"]')!);
    expect(getState().rowErrors.w1).toBeUndefined();
    expect(getState().ui.activeWorktreeId).toBeNull();
  });

  it("draws an archived row with no mark, no lines, and archived before the branch", () => {
    const row = renderRow(worktree({ archived_at_ms: 1 }), [agent("p1", "working")]);
    expect(row.querySelector(".wt-row .state")).toBeNull();
    expect(row.querySelectorAll(".wt-l")).toHaveLength(0);
    expect(row.querySelector(".wt-branch")).toHaveTextContent("archived · feat/kobe");
  });

  it("draws the archive in progress as a line with the gray twinkle", () => {
    const row = renderRow(worktree({ archiving: true }));
    expect(lineTexts(row, "problem")).toEqual(["archiving"]);
    expect(row.querySelector(".wt-l-problem .state")).toHaveAttribute("data-mark", "archiving");
    expect(row.querySelector(".wt-trail .state")).toBeNull();
  });
});

describe("nothing on the row is cut off", () => {
  it("wraps the text of the row and never draws an ellipsis, apart from the live ticker", () => {
    expect(rowCss.replace(/\.wt-line-ticker[^{]*\{[^}]*\}/g, "")).not.toMatch(/text-overflow/);
    expect(rowCss).toMatch(/\.wt-branch \{[^}]*overflow-wrap: anywhere/);
    expect(rowCss).toMatch(/\.wt-line-text \{[^}]*overflow-wrap: anywhere/);
    expect(rowCss).toMatch(/\.wt-l-text \{[^}]*overflow-wrap: anywhere/);
    expect(rowCss).toMatch(/\.wt-name \{[^}]*overflow-wrap: anywhere/);
  });

  it("keeps a long branch and a long question whole in the DOM", () => {
    const branch = "feat/checkout-with-a-rather-long-branch-name-that-goes-on-and-on";
    const question = "allow Bash: pnpm test --filter auth --reporter verbose --run the-whole-suite?";
    setState({ attention: [{ id: "a1", worktree_id: "w1", pane_id: "p1", level: "attention", message: question, created_at_ms: 1, viewed_at_ms: null, kind: "waiting", url: null, agent_kind: "claude", resolved_at_ms: null }] });
    const row = renderRow(worktree({ branch }), [agent("p1", "waiting")]);
    expect(row.querySelector(".wt-branch")!.textContent).toBe(branch);
    expect(lineTexts(row, "agent")).toEqual([`claude${question}`]);
  });
});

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
const needsNames = (c: HTMLElement) => [...c.querySelectorAll(".needs-group .wt-name-text")].map((n) => n.textContent);

describe("the flat sidebar", () => {
  const repos = [
    { id: "r1", path: "/src", name: "src", exists: true, remote_url: null },
    { id: "r2", path: "/lab", name: "lab", exists: true, remote_url: null },
  ];
  const machine = { name: "studio", target: "studio", state: "connected" as const, problem: null, host_name: null, version: null };

  it("has no fold, no chevron, no lens switch, and no repository head", () => {
    setState({ repos, worktrees: [worktree({ id: "w1", name: "akita" }), worktree({ id: "w2", name: "zama", repo_id: "r2" })] });
    const { container } = render(<Sidebar />);
    expect(rowNames(container)).toEqual(["akita", "zama"]);
    expect(container.querySelector(".chevron, .repo-head, .machine-head[aria-expanded]")).toBeNull();
    expect(screen.queryByRole("button", { name: /group by/i })).toBeNull();
  });

  it("shows the repository before the branch of a worktree, and nothing extra on a loose space", () => {
    setState({ repos, worktrees: [worktree({ id: "w1", name: "akita" }), worktree({ id: "w3", name: "notes", repo_id: "", kind: "loose", branch: null })] });
    const { container } = render(<Sidebar />);
    const branches = [...container.querySelectorAll(".wt-branch")].map((b) => b.textContent);
    expect(branches).toEqual(["srcfeat/kobe"]);
    expect(container.querySelector(".wt-repo")).toHaveTextContent("src");
  });

  it("shows a pinned space once, above the others, with a pin mark and no pinned head, until the user unpins it", () => {
    setState({ repos, worktrees: [worktree({ id: "w1", name: "akita" }), worktree({ id: "w2", name: "zama" })] });
    setPinned("w2", true);
    const { container } = render(<Sidebar />);
    expect(rowNames(container)).toEqual(["zama", "akita"]);
    expect(container.querySelectorAll(".wt-pin")).toHaveLength(1);
    expect(container).not.toHaveTextContent("pinned");
    act(() => setPinned("w2", false));
    expect(rowNames(container)).toEqual(["akita", "zama"]);
  });

  it("shows plain machine heads only when another machine exists", () => {
    setState({ repos, worktrees: [worktree({ id: "w1", name: "akita" }), worktree({ id: "studio/w9", name: "remote", repo_id: "", kind: "loose" })] });
    const { container } = render(<Sidebar />);
    expect(container.querySelector(".machine-head")).toBeNull();
    act(() => setState({ machines: [machine] }));
    expect([...container.querySelectorAll(".machine-name")].map((n) => n.textContent)).toEqual(["this Mac", "studio"]);
    expect(rowNames(container)).toEqual(["akita", "remote"]);
  });
});

describe("the needs-you group", () => {
  const repo = { id: "r1", path: "/src", name: "src", exists: true, remote_url: null };

  it("shows a space that needs you at the top and not again below, and goes away when nothing needs you", () => {
    setState({ repos: [repo], worktrees: [worktree({ id: "w1", name: "akita" }), worktree({ id: "w2", name: "zama" })], agents: { p1: { ...agent("p1", "waiting"), worktree_id: "w2" } } });
    const { container } = render(<Sidebar />);
    expect(needsNames(container)).toEqual(["zama"]);
    expect(rowNames(container)).toEqual(["zama", "akita"]);
    act(() => setState({ agents: { p1: { ...agent("p1", "working"), worktree_id: "w2" } } }));
    expect(rowNames(container)).toEqual(["akita", "zama"]);
    expect(container.querySelector(".needs-group")).toBeNull();
  });

  it("dismisses a stale space from its row and all of them from the head, and stops no process", () => {
    const review = { id: "c1", worktree_id: "w1", pane_id: null, level: "attention", message: "A renamed", created_at_ms: 1, viewed_at_ms: null, kind: "checkpoint", url: null, agent_kind: null, resolved_at_ms: null } as const;
    setState({
      repos: [repo],
      worktrees: [worktree({ id: "w1", name: "akita" }), worktree({ id: "w2", name: "zama" }), worktree({ id: "w3", name: "asks" })],
      attention: [review],
      agents: { p2: { ...agent("p2", "dead"), worktree_id: "w2" }, p3: { ...agent("p3", "waiting"), worktree_id: "w3" } },
    });
    vi.mocked(rpc).mockClear();
    const { container } = render(<Sidebar />);
    expect(needsNames(container)).toEqual(["asks", "zama", "akita"]);
    expect(container.querySelectorAll(".needs-group .wt-dismiss")).toHaveLength(2);
    fireEvent.click(container.querySelector('.wt-row[data-flip="w2"] .wt-dismiss')!);
    expect(vi.mocked(rpc).mock.calls).toEqual([["agent_seen", { pane_id: "p2" }]]);
    vi.mocked(rpc).mockClear();
    fireEvent.click(screen.getByRole("button", { name: "dismiss all" }));
    expect(vi.mocked(rpc).mock.calls.map(([call]) => call).sort()).toEqual(["agent_seen", "checkpoint_resolve"]);
    expect(getState().ui.activeWorktreeId).toBeNull();
  });

  it("does not show a closed space with an old review or an unseen dead agent", () => {
    const review = { id: "c1", worktree_id: "w1", pane_id: null, level: "attention", message: "A renamed", created_at_ms: 1, viewed_at_ms: null, kind: "checkpoint", url: null, agent_kind: null, resolved_at_ms: null } as const;
    setState({ repos: [repo], worktrees: [worktree({ id: "w1", name: "akita", tab_count: 0 }), worktree({ id: "w2", name: "zama", tab_count: 0 })], attention: [review], agents: { p2: { ...agent("p2", "dead"), worktree_id: "w2" } } });
    const { container } = render(<Sidebar />);
    expect(container.querySelector(".needs-group")).toBeNull();
  });

  it("names the machine of a space from another machine", () => {
    setState({ repos: [repo], worktrees: [worktree({ id: "studio/w9", name: "remote", repo_id: "", kind: "loose" })], agents: { p1: { ...agent("p1", "waiting"), worktree_id: "studio/w9" } } });
    const { container } = render(<Sidebar />);
    expect(container.querySelector(".needs-group .wt-where")).toHaveTextContent("on studio");
  });
});

describe("worktree hover card", () => {
  it("shows every agent with its state in words, the git state, and the last activity", () => {
    const w = worktree({ git: { dirty: true, files_changed: 2, untracked: 0, conflicts: 0, insertions: 5, deletions: 1, ahead: 1, behind: 0, upstream: "origin/feat/kobe" } as Worktree["git"], last_active_ms: Date.now() });
    setState({ worktrees: [w], agents: { p1: agent("p1", "working"), p2: { ...agent("p2", "waiting"), kind: "codex" } } });
    const { container } = render(<WorktreePreview w={w} />);
    expect(screen.getAllByText("feat/kobe")).toHaveLength(1);
    expect(screen.getByText("2 files")).toBeInTheDocument();
    expect(screen.getByText("↑1 ↓0")).toBeInTheDocument();
    const agents = [...container.querySelectorAll(".wt-hover-line")].map((row) => row.querySelector(".wt-line-text")!.textContent);
    expect(agents).toEqual(["claudeworking", "codexneeds you"]);
    expect(container.querySelector(".wt-hover-when")!.textContent).toMatch(/ago$/);
    expect([...container.querySelectorAll(".wt-hover-title")].map((t) => t.textContent)).toEqual(["agents", "git"]);
  });

  it("puts each subagent one level in, with its kind, its task, and its age", () => {
    const withSubs = { ...agent("p1", "working"), subagents: [{ id: "a", label: "Explore", description: "find every eslint-disable", state: "exited" as const, started_at_ms: 0, updated_at_ms: 0 }] };
    setState({ agents: { p1: withSubs } });
    const { container } = render(<WorktreePreview w={worktree()} />);
    const sub = container.querySelector(".wt-line-sub")!;
    expect(sub.querySelector(".state-small")).toHaveAttribute("data-mark", "done");
    expect(sub.querySelector(".wt-line-text")!.textContent).toBe("Explorefind every eslint-disable");
    expect(sub.querySelector(".wt-line-meta")!.textContent).toMatch(/ d$/);
  });
});
