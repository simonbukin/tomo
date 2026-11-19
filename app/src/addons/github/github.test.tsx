import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PullRequest } from "../../generated";
import type { Frame, Repo, Worktree } from "../../types";

const replies = vi.hoisted(() => ({}) as Record<string, unknown>);
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn(() => Promise.resolve()) }));
vi.mock("../../api", async (importOriginal) => (await import("../../test-api")).mockApi(await importOriginal<typeof import("../../api")>(), vi.fn((method: string) => Promise.resolve(replies[method] ?? null))));

const { rpc } = await import("../../api");
const { openUrl } = await import("@tauri-apps/plugin-opener");
const { getState, setState } = await import("../../store");
const { applyFrame } = await import("../../daemonSync");
const { RightSidebar } = await import("../../RightSidebar");
const { RightRail } = await import("../../shell/RightRail");
const { WorktreeLinks } = await import("../../WorktreeLines");
const { WorktreePreview } = await import("../../WorktreePreview");
const { RepoAvatar } = await import("../../Sidebar");
const { defaultUi } = await import("../../uiState");

const wt = { id: "w1", name: "kobe", repo_id: "r1", path: "/src/kobe", branch: "feat/kobe", head: "abc1234", detached: false, exists: true, archived_at_ms: null, git: null, metadata: { state: null, tags: [], project: null, display_name: null } } as unknown as Worktree;
const pr = (patch: Partial<PullRequest> = {}): PullRequest => ({ number: 12, title: "Add kobe", url: "https://github.com/acme/acme/pull/12", state: "open", draft: false, review_decision: null, mergeable: null, checks_passed: 0, checks_failed: 0, checks_pending: 0, fetched_at_ms: 1, head: "feat/kobe", tickets: [], updated_at_ms: 0, touched_ms: 0, ...patch });
const prChanged = (value: PullRequest | null) => act(() => applyFrame({ event: "pr_changed", data: { worktree_id: "w1", pr: value, prs: value ? [value] : [] } } as Frame));
const prCalls = () => vi.mocked(rpc).mock.calls.filter(([method]) => method === "pr_status");
const section = () => document.querySelector('[data-section="pr"]');
const headValue = () => section()?.querySelector(".panel-head-value")?.textContent;

const initial = getState();
beforeEach(() => setState({ ...initial, loaded: true, worktrees: [wt], prs: {}, ui: { ...defaultUi, view: "worktree", activeWorktreeId: "w1" } }));
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.mocked(rpc).mockClear();
  Object.keys(replies).forEach((k) => delete replies[k]);
});

describe("the Pull request section of the right panel", () => {
  it("asks pr_status when it mounts and every 120 s while it stays mounted", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const { unmount } = render(<RightSidebar worktree={wt} />);
    expect(prCalls()).toEqual([["pr_status", { worktree_id: "w1" }]]);
    await act(async () => vi.advanceTimersByTime(119_999));
    expect(prCalls()).toHaveLength(1);
    await act(async () => vi.advanceTimersByTime(1));
    expect(prCalls()).toHaveLength(2);
    unmount();
    vi.advanceTimersByTime(240_000);
    expect(prCalls()).toHaveLength(2);
  });

  it("does not ask for a worktree whose directory is missing", () => {
    render(<RightSidebar worktree={{ ...wt, exists: false }} />);
    expect(prCalls()).toEqual([]);
  });

  it("says the next step in the head, then the title, the review and the checks", async () => {
    replies.pr_status = { available: true, reason: null, pr: pr({ review_decision: "review_required", mergeable: "conflicting", checks_passed: 11, checks_failed: 1 }), prs: [] };
    render(<RightSidebar worktree={wt} />);
    await screen.findAllByText("Add kobe", { exact: false });
    expect(headValue()).toBe("needs review");
    expect(section()?.querySelector(".pr-title")).toHaveTextContent("Add kobe #12");
    expect([...section()!.querySelectorAll(".pr-line")].map((l) => l.textContent)).toEqual(["review asked", "1 check failing", "conflicts with the base branch"]);
  });

  it("opens the pull request on GitHub from its title", async () => {
    replies.pr_status = { available: true, reason: null, pr: pr(), prs: [] };
    render(<RightSidebar worktree={wt} />);
    await screen.findAllByText("Add kobe", { exact: false });
    fireEvent.click(section()!.querySelector(".pr-title")!);
    expect(openUrl).toHaveBeenCalledWith("https://github.com/acme/acme/pull/12");
  });

  it("shows the gh reason when pull requests are unavailable", async () => {
    replies.pr_status = { available: false, reason: "gh is not installed", pr: null, prs: [] };
    render(<RightSidebar worktree={wt} />);
    expect(await screen.findByText("gh is not installed")).toBeInTheDocument();
  });

  it("says when the branch has no pull request", async () => {
    replies.pr_status = { available: true, reason: null, pr: null, prs: [] };
    render(<RightSidebar worktree={wt} />);
    expect(await screen.findByText("No pull request for this branch")).toBeInTheDocument();
    expect(headValue()).toBe("none");
  });

  it("replaces the pull request on screen when pr_changed arrives", async () => {
    replies.pr_status = { available: true, reason: null, pr: pr(), prs: [] };
    render(<RightSidebar worktree={wt} />);
    await screen.findAllByText("Add kobe", { exact: false });
    prChanged(pr({ state: "merged", updated_at_ms: Date.now() - 2 * 3_600_000 }));
    expect(headValue()).toBe("merged 2h ago");
  });
});

describe("GitHub marks outside the inspector", () => {
  it("puts a dot on the Pull request icon of the right rail when the pull request needs you", () => {
    render(<RightRail worktree={wt} />);
    expect(screen.getByRole("button", { name: "Pull request" })).toBeInTheDocument();
    prChanged(pr({ review_decision: "changes_requested" }));
    expect(screen.getByRole("button", { name: "Pull request: changes requested" })).toBeInTheDocument();
    prChanged(pr({ review_decision: "approved", checks_failed: 2 }));
    expect(screen.getByRole("button", { name: "Pull request: checks failing" })).toBeInTheDocument();
    prChanged(pr({ state: "merged" }));
    expect(screen.getByRole("button", { name: "Pull request: merged" })).toBeInTheDocument();
  });

  it("names every state of the head in one line, checked in order: state, approval, CI", async () => {
    const { prHead } = await import("./model");
    const now = 10 * 3_600_000;
    const text = (patch: Partial<PullRequest>) => prHead(pr(patch), now).text;
    expect(text({ draft: true, checks_failed: 3 })).toBe("draft");
    expect(text({ review_decision: "review_required" })).toBe("needs review");
    expect(text({ review_decision: "changes_requested", checks_failed: 1 })).toBe("changes requested");
    expect(text({ review_decision: "approved", checks_pending: 2 })).toBe("checks running");
    expect(text({ review_decision: "approved", checks_failed: 2 })).toBe("2 checks failing");
    expect(text({ review_decision: "approved", checks_passed: 12 })).toBe("ready to merge");
    expect(text({ state: "merged", updated_at_ms: now - 2 * 3_600_000 })).toBe("merged 2h ago");
    expect(text({ state: "closed" })).toBe("closed");
  });

  it("puts the pull request on the name line, its icon in the color of its state", () => {
    const icon = () => document.querySelector(".wt-link .wt-link-icon")!.getAttribute("style");
    const { container } = render(<WorktreeLinks w={wt} />);
    expect(container.textContent).toBe("");
    prChanged(pr());
    expect(container.textContent).toBe("#12");
    expect(icon()).toContain("var(--working)");
    prChanged(pr({ draft: true }));
    expect(icon()).toContain("var(--fg-3)");
    prChanged(pr({ checks_failed: 2 }));
    expect(icon()).toContain("var(--danger)");
    prChanged(pr({ state: "merged" }));
    expect(icon()).toContain("rgb(138, 111, 209)");
    prChanged(pr({ state: "closed" }));
    expect(icon()).toContain("var(--danger)");
  });

  it("gives the hover card the title, the state, the checks, and the review", () => {
    prChanged(pr({ checks_passed: 3, review_decision: "review_required" }));
    const { container } = render(<WorktreePreview w={wt} />);
    expect(container.querySelector(".link-line")).toHaveTextContent("#12Add kobe, open, checks passing, review requested");
    prChanged(pr({ checks_failed: 2 }));
    expect(screen.getByText(", 2 checks failing")).toHaveClass("wt-tone-bad");
  });

  it("opens a pull request on a click in the hover card, and offers its menu on a right click", () => {
    prChanged(pr());
    const { container } = render(<WorktreePreview w={wt} />);
    const line = container.querySelector(".link-line")!;
    expect(line).toHaveAttribute("href", "https://github.com/acme/acme/pull/12");
    fireEvent.click(line);
    expect(openUrl).toHaveBeenCalledWith("https://github.com/acme/acme/pull/12");
    fireEvent.contextMenu(line);
    expect(getState().menu?.items.map((i) => ("label" in i ? i.label : "-"))).toEqual(["Open", "Copy link", "Copy #12"]);
  });

  it("stacks every pull request of the worktree on the name line, the newest first, and lists them in the hover card", () => {
    const first = pr({ number: 9, title: "Earlier", head: "feat/old", state: "merged", touched_ms: 100 });
    const now = pr({ touched_ms: 300 });
    act(() => applyFrame({ event: "pr_changed", data: { worktree_id: "w1", pr: now, prs: [now, first] } } as Frame));
    const { container } = render(<WorktreeLinks w={wt} />);
    expect(container.querySelectorAll(".wt-link-stack .wt-link-icon")).toHaveLength(2);
    expect(container.textContent).toBe("#12+1");
    const card = render(<WorktreePreview w={wt} />).container;
    expect([...card.querySelectorAll(".link-id")].map((e) => e.textContent)).toEqual(["#12", "#9"]);
    expect(card.querySelector(".link-now")).toHaveTextContent("this branch");
  });

  it("shows the owner avatar for a GitHub remote only", () => {
    const repo = (remote_url: string | null): Repo => ({ id: "r1", name: "acme", path: "/r", exists: true, remote_url });
    const { container, rerender } = render(<RepoAvatar repo={repo("git@github.com:acme/acme.git")} />);
    expect(container.querySelector("img")).toHaveAttribute("src", "https://github.com/acme.png?size=64");
    rerender(<RepoAvatar repo={repo("https://gitlab.com/acme/acme")} />);
    expect(container.querySelector("img")).toBeNull();
    rerender(<RepoAvatar repo={repo(null)} />);
    expect(container.querySelector("img")).toBeNull();
  });
});

describe("GitHub remote owner", () => {
  it("reads the owner from the remote forms that the daemon parsed before", async () => {
    const { githubOwner } = await import("./model");
    expect(githubOwner("git@github.com:acme/acme.git")).toBe("acme");
    expect(githubOwner("https://github.com/acme/acme")).toBe("acme");
    expect(githubOwner("http://github.com/acme/acme.git/")).toBe("acme");
    expect(githubOwner("ssh://git@github.com/acme/acme.git")).toBe("acme");
    expect(githubOwner("https://gitlab.com/acme/acme")).toBeNull();
    expect(githubOwner("https://github.com/acme")).toBeNull();
    expect(githubOwner("https://github.com/acme/acme/tree/main")).toBeNull();
    expect(githubOwner("git@github.com:/acme")).toBeNull();
    expect(githubOwner(null)).toBeNull();
  });
});
