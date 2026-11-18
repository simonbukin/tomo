import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReviewList, ReviewPr } from "../../generated";
import type { Frame, Worktree } from "../../types";

const replies = vi.hoisted(() => ({}) as Record<string, unknown>);
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn(() => Promise.resolve()) }));
vi.mock("../../api", async (importOriginal) => (await import("../../test-api")).mockApi(await importOriginal<typeof import("../../api")>(), vi.fn((method: string) => Promise.resolve(replies[method] ?? null))));

const { rpc } = await import("../../api");
const { getState, setState } = await import("../../store");
const { applyFrame } = await import("../../daemonSync");
const { defaultUi } = await import("../../uiState");
const { Reviews } = await import("./Reviews");
const { reviewCount, reviewGroups, reviewWorktree } = await import("./reviewModel");
const { Sidebar } = await import("../../Sidebar");

const review = (number: number, patch: Partial<ReviewPr> = {}): ReviewPr => ({
  repo_id: "r1",
  number,
  title: `Fix the thing ${number}`,
  url: `https://github.com/acme/acme/pull/${number}`,
  author: "ana",
  draft: false,
  why: "other",
  cross_repo: false,
  branch: `eng-${number}`,
  head_oid: "abc",
  review_decision: null,
  checks: "success",
  additions: 10,
  deletions: 2,
  activity_ms: Date.now() - 60_000,
  tickets: [],
  ...patch,
});
const list = (prs: ReviewPr[]): ReviewList => ({ available: true, reason: null, prs, fetched_at_ms: Date.now() });
const wt = (branch: string, patch: Partial<Worktree> = {}) => ({ id: `w-${branch}`, repo_id: "r1", branch, exists: true, ...patch }) as unknown as Worktree;
const reviewsChanged = (value: ReviewList) => act(() => applyFrame({ event: "reviews_changed", data: { reviews: value } } as Frame));

const initial = getState();
beforeEach(() => setState({ ...initial, loaded: true, worktrees: [], reviews: undefined, ui: { ...defaultUi, view: "reviews" } }));
afterEach(() => {
  cleanup();
  vi.mocked(rpc).mockClear();
  Object.keys(replies).forEach((k) => delete replies[k]);
});

describe("review model", () => {
  it("groups by who acts next, keeps the daemon order, and hides drafts on request", () => {
    const prs = [review(1, { why: "requested" }), review(2, { why: "team_requested", draft: true }), review(3, { why: "reviewed" }), review(4, { why: "approved" }), review(5)];
    expect(reviewGroups(prs, true).map((g) => [g.id, g.prs.map((p) => p.number)])).toEqual([["todo", [1, 2]], ["waiting", [3]], ["approved", [4]], ["other", [5]]]);
    expect(reviewGroups(prs, false)[0].prs.map((p) => p.number)).toEqual([1]);
  });

  it("counts only the requests that you answer yourself", () => {
    const s = { ...getState(), reviews: list([review(1, { why: "requested" }), review(2, { why: "new_commits" }), review(3, { why: "team_requested" })]) };
    expect(reviewCount(s)).toBe(2);
    expect(reviewCount({ ...s, reviews: undefined })).toBe(0);
  });

  it("finds the worktree of the review branch in the same repository only", () => {
    const pr = review(7);
    expect(reviewWorktree([wt("eng-7", { repo_id: "r2" }), wt("eng-7", { exists: false }), wt("eng-7")], pr)?.repo_id).toBe("r1");
    expect(reviewWorktree([wt("main")], pr)).toBeUndefined();
  });
});

describe("Reviews view", () => {
  it("asks the daemon for the list when it mounts and shows each group", async () => {
    replies.review_list = list([review(1, { why: "requested", title: "Add the parser" }), review(2)]);
    render(<Reviews />);
    expect(vi.mocked(rpc).mock.calls.find(([m]) => m === "review_list")).toEqual(["review_list", { refresh: false }]);
    expect(await screen.findByText("Add the parser")).toBeTruthy();
    expect(screen.getByText("asked you")).toBeTruthy();
    expect(screen.getByText("1 need you")).toBeTruthy();
    expect(screen.queryByText("Fix the thing 2"), "everything else starts closed").toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /everything else/ }));
    expect(screen.getByText("Fix the thing 2")).toBeTruthy();
  });

  it("checks out a row in a worktree and opens it", async () => {
    replies.review_list = list([review(3, { why: "requested" })]);
    replies.review_open = { worktree_id: "w-eng-3", created: true };
    render(<Reviews />);
    fireEvent.click(await screen.findByText("Fix the thing 3"));
    await act(async () => {});
    expect(vi.mocked(rpc).mock.calls.find(([m]) => m === "review_open")).toEqual(["review_open", { repo_id: "r1", number: 3 }]);
    expect(getState().ui).toMatchObject({ view: "worktree", activeWorktreeId: "w-eng-3" });
  });

  it("says why GitHub is not available", async () => {
    replies.review_list = { available: false, reason: "gh is not installed", prs: [], fetched_at_ms: 1 };
    render(<Reviews />);
    expect(await screen.findByText("gh is not installed")).toBeTruthy();
  });

  it("shows the direct requests on the sidebar button, and an event changes them", () => {
    render(<Sidebar />);
    const button = () => screen.getByRole("button", { name: /^reviews/ });
    expect(button().textContent).toBe("reviews");
    reviewsChanged(list([review(1, { why: "requested" }), review(2, { why: "team_requested" })]));
    expect(button().textContent).toBe("reviews1");
  });
});
