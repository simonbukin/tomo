import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChangedFile } from "./generated";
import type { AgentPresence, AttentionItem, ProcessInfo, Worktree } from "./types";

vi.mock("./api", async (importOriginal) => (await import("./test-api")).mockApi(await importOriginal<typeof import("./api")>(), vi.fn(() => Promise.resolve(null))));

const { rpc, encodeBase64 } = await import("./api");
const { RightSidebar } = await import("./RightSidebar");
const { getState, setState } = await import("./store");
const { defaultUi } = await import("./uiState");
const { aPane } = await import("./test-fixtures");

const git = { branch: "you/needs-you-dismiss", head: "abc1234", detached: false, dirty: true, files_changed: 6, untracked: 1, conflicts: 0, insertions: 148, deletions: 62, ahead: 2, behind: 0, upstream: "origin/you/needs-you-dismiss" };
const wt = { id: "w1", name: "kobe", repo_id: "r1", path: "/src/kobe", branch: "you/needs-you-dismiss", head: "abc1234", detached: false, exists: true, archived_at_ms: null, git, metadata: { tags: [], display_name: null } } as unknown as Worktree;

const changes: ChangedFile[] = [
  { path: "app/src/Sidebar.tsx", change: "modified", insertions: 64, deletions: 31 },
  { path: "app/src/rowState.ts", change: "added", insertions: 26, deletions: 0 },
  { path: "notes.md", change: "untracked", insertions: 0, deletions: 0 },
];
const now = Date.now();
const mocked = rpc as unknown as ReturnType<typeof vi.fn>;
const reply = (answers: Record<string, unknown>) => mocked.mockImplementation((method: string) => Promise.resolve(answers[method] ?? null));
const head = (container: HTMLElement, id: string) => container.querySelector(`[data-section="${id}"] .panel-head`) as HTMLElement;
const isOpen = (container: HTMLElement, id: string) => container.querySelector(`[data-section="${id}"]`)?.getAttribute("data-open") === "true";

const initial = getState();
beforeEach(() => setState({ ...initial, loaded: true, worktrees: [wt], attention: [], agents: {}, changes: {}, reviewSeen: {}, ui: { ...defaultUi, view: "worktree", activeWorktreeId: "w1" } }));
afterEach(() => {
  cleanup();
  mocked.mockImplementation(() => Promise.resolve(null));
  mocked.mockClear();
});

describe("the right panel", () => {
  it("is one column of sections in a fixed order, each head with its title, one value, then the chevron", () => {
    const { container } = render(<RightSidebar worktree={wt} />);
    expect([...container.querySelectorAll("[data-section]")].map((s) => s.getAttribute("data-section"))).toEqual(["git", "pr", "ports", "changes", "processes", "sessions"]);
    const git = head(container, "git");
    expect(git.querySelector(".panel-head-title")?.textContent).toBe("Git");
    expect(git.querySelector(".panel-head-value")?.textContent).toBe("+148−62");
    expect(git.lastElementChild?.classList.contains("panel-chevron")).toBe(true);
  });

  it("opens Git, Pull request, Ports and Changed files, and starts Processes and Sessions closed", () => {
    const { container } = render(<RightSidebar worktree={wt} />);
    expect(["git", "pr", "ports", "changes", "processes", "sessions"].map((id) => isOpen(container, id))).toEqual([true, true, true, true, false, false]);
  });

  it("remembers a section the person closes or opens", () => {
    const { container } = render(<RightSidebar worktree={wt} />);
    fireEvent.click(head(container, "git"));
    fireEvent.click(head(container, "processes"));
    expect(getState().ui.closedSections).toEqual(["sessions", "git"]);
  });

  it("shows the branch, the upstream remote with how far ahead, and the changes as a label and value grid", () => {
    const { container } = render(<RightSidebar worktree={wt} />);
    const grid = container.querySelector('[data-section="git"] .panel-grid')!;
    expect([...grid.children].map((c) => c.textContent)).toEqual(["branch", "you/needs-you-dismiss", "upstream", "origin ↑2", "changes", "6 files, 1 untracked"]);
  });
});

describe("Changed files", () => {
  it("lists each file with its status letter, name, folder and line counts, and opens its diff on a click", async () => {
    reply({ git_changes: changes });
    const { container } = render(<RightSidebar worktree={wt} />);
    await screen.findByText("Sidebar.tsx");
    const rows = [...container.querySelectorAll(".change-row")];
    expect(rows.map((r) => [r.querySelector(".change-letter")?.textContent, r.querySelector(".change-name")?.textContent, r.querySelector(".change-folder")?.textContent?.trim() ?? "", r.querySelector(".panel-counts")?.textContent])).toEqual([
      ["M", "Sidebar.tsx", "app/src", "+64−31"],
      ["A", "rowState.ts", "app/src", "+26"],
      ["?", "notes.md", "", ""],
    ]);
    expect(head(container, "changes").querySelector(".panel-head-value")?.textContent).toBe("3");
    fireEvent.click(rows[0]);
    expect(mocked).toHaveBeenCalledWith("editor_open", { worktree_id: "w1", path: "app/src/Sidebar.tsx", line: null, col: null, tab_id: null, diff: true });
  });
});

describe("Processes", () => {
  const proc = (pid: number, ppid: number | null, name: string, cmd: string, depth: number, cpu: number): ProcessInfo => ({ pid, ppid, name, cmd, cwd: null, cpu_percent: cpu, rss_bytes: 0, start_time_s: 0, worktree_id: "w1", pane_id: "p1", ownership: "owned", depth });

  it("is flat, and a child says where it came from with its cpu and pid", async () => {
    setState({ ui: { ...getState().ui, closedSections: [] } });
    reply({ ps: [proc(81203, null, "claude", "claude", 0, 3), proc(81377, 81203, "node", "node /w/node_modules/.bin/vitest", 1, 41)] });
    const { container } = render(<RightSidebar worktree={wt} />);
    await screen.findByText("vitest");
    expect([...container.querySelectorAll(".proc-flat-row")].map((r) => r.textContent)).toEqual(["claude3%81203", "vitest from claude41%81377"]);
  });
});

describe("agent sessions", () => {
  const session = (id: string, title: string) => ({ kind: "claude", id, title, branch: null, updated_at_ms: now - 12 * 60_000, turns: 3, path: `/s/${id}.jsonl` });
  const agent = { pane_id: "p1", worktree_id: "w1", kind: "claude", state: "working", session_ref: "live", authority: "hook", updated_at_ms: now, pid: 1 } as unknown as AgentPresence;
  const value = (container: HTMLElement) => head(container, "sessions").querySelector(".panel-head-value")?.textContent ?? null;

  it("counts the sessions in the head; the running one goes to its tab and the other resumes", async () => {
    reply({ session_list: [session("live", "fix the build"), session("old", "write the docs")] });
    setState({ agents: { p1: agent }, ui: { ...getState().ui, closedSections: [] } });
    const { container } = render(<RightSidebar worktree={wt} />);
    await screen.findByText("write the docs");
    expect(value(container)).toBe("2");
    expect(screen.getByText("running")).toBeTruthy();
    fireEvent.click(screen.getByText("fix the build"));
    expect(mocked).toHaveBeenCalledWith("pane_focus", { pane_id: "p1" });
  });

  it("says there are no sessions and shows no count", async () => {
    reply({ session_list: [] });
    setState({ ui: { ...getState().ui, closedSections: [] } });
    const { container } = render(<RightSidebar worktree={wt} />);
    await screen.findByText("No agent sessions started here");
    expect(value(container)).toBeNull();
  });
});

describe("Changes", () => {
  it("says a loose folder outside git is not a git folder, instead of loading for ever", async () => {
    mocked.mockImplementation((method: string) => (method === "git_changes" ? Promise.reject(new Error("/Users/you/notes is not a git folder")) : Promise.resolve(null)));
    const { container } = render(<RightSidebar worktree={wt} />);
    const section = container.querySelector('[data-section="changes"]') as HTMLElement;
    expect(await within(section).findByText("Not a git folder")).toBeTruthy();
    expect(section.querySelector(".skeleton, [aria-label='reading changes']")).toBeNull();
  });
});

describe("Review", () => {
  const ask: AttentionItem = { id: "c1", worktree_id: "w1", pane_id: "p1", level: "attention", message: "Renamed the echo layer.", created_at_ms: now - 40 * 60_000, viewed_at_ms: null, kind: "checkpoint", url: null, agent_kind: "claude", resolved_at_ms: null };
  const claude = { pane_id: "p1", worktree_id: "w1", kind: "claude", state: "waiting", sleep: null } as unknown as AgentPresence;
  const withReview = () => setState({ connected: true, attention: [ask], panes: { p1: aPane({ id: "p1" }) }, agents: { p1: claude } });

  it("opens on top while an agent asks, and closes the other sections without forgetting the saved ones", async () => {
    reply({ git_changes: changes });
    withReview();
    const { container } = render(<RightSidebar worktree={wt} />);
    expect(container.querySelector("[data-section]")?.getAttribute("data-section")).toBe("review");
    expect(["review", "git", "changes"].map((id) => isOpen(container, id))).toEqual([true, false, false]);
    fireEvent.click(head(container, "git"));
    expect(isOpen(container, "git")).toBe(true);
    expect(getState().ui.closedSections).toEqual(defaultUi.closedSections);
    const review = container.querySelector('[data-section="review"]') as HTMLElement;
    expect(within(review).getByText("claude asks for a review")).toBeTruthy();
    expect(await within(review).findByText("3 files")).toBeTruthy();
  });

  it("ticks a file once the person opens its diff", async () => {
    reply({ git_changes: changes });
    withReview();
    const { container } = render(<RightSidebar worktree={wt} />);
    const review = container.querySelector('[data-section="review"]') as HTMLElement;
    fireEvent.click(await within(review).findByText("rowState.ts"));
    expect(within(review).getByText("3 files, 1 seen")).toBeTruthy();
    expect(review.querySelector('[data-seen] .review-name')?.textContent).toBe("rowState.ts");
  });

  it("sends the note to the agent's tab, and Accept resolves the request", async () => {
    withReview();
    render(<RightSidebar worktree={wt} />);
    fireEvent.change(screen.getByPlaceholderText("Note for claude"), { target: { value: "Keep the old name in the docs." } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Send note" })));
    expect(mocked).toHaveBeenCalledWith("pane_send", { pane_id: "p1", data_base64: encodeBase64("Keep the old name in the docs.\r") });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Accept" })));
    expect(mocked).toHaveBeenCalledWith("checkpoint_resolve", { id: "c1" });
  });

  it("keeps Send note off once the agent is gone and a shell has its place", () => {
    withReview();
    setState({ panes: { p1: aPane({ id: "p1", origin: "restored" }) }, agents: {} });
    render(<RightSidebar worktree={wt} />);
    fireEvent.change(screen.getByPlaceholderText("Note for claude"), { target: { value: "ls" } });
    expect((screen.getByRole("button", { name: "Send note" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("starts a new review with an empty note, so a note never reaches the agent of another review", () => {
    withReview();
    const { rerender } = render(<RightSidebar worktree={wt} />);
    fireEvent.change(screen.getByPlaceholderText("Note for claude"), { target: { value: "for c1" } });
    act(() => setState({ attention: [{ ...ask, id: "c2", pane_id: "p2" }], panes: { p1: aPane({ id: "p1" }), p2: aPane({ id: "p2" }) }, agents: { p1: claude, p2: { ...claude, pane_id: "p2" } } }));
    rerender(<RightSidebar worktree={wt} />);
    expect((screen.getByPlaceholderText("Note for claude") as HTMLTextAreaElement).value).toBe("");
  });
});
