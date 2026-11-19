import { GitMerge, GitPullRequest, GitPullRequestClosed, GitPullRequestDraft } from "lucide-react";
import type { PullRequest } from "../../generated";
import { GLYPH, type BranchTone } from "../../glyphs";
import { durationLabel } from "../../previewModel";
import type { RailMarker } from "../../rail";
import type { State } from "../../store";
import type { Id, Worktree } from "../../types";
import type { SearchGroup, WorktreeLink } from "../types";
import { prOf, prsOf } from "./state";

const openWorktree = (id: Id) => (): void => void import("../../actions").then((a) => a.openWorktree(id));

/** The pull request of each worktree that the inspector asked about, by number and title. Enter opens the worktree. */
export const searchSources: SearchGroup[] = [
  {
    id: "github",
    label: "Pull requests",
    entries: (s) =>
      s.worktrees.flatMap((w) => {
        const pr = prOf(s, w.id);
        return pr ? [{ key: `github-pr:${w.id}`, label: `#${pr.number} ${pr.title}`, hint: `${w.name}, ${pr.draft ? "draft" : pr.state}`, run: openWorktree(w.id) }] : [];
      }),
  },
];

const GITHUB_REMOTE_PREFIXES = ["git@github.com:", "https://github.com/", "http://github.com/", "ssh://git@github.com/"];

/** The owner of an `owner/name` GitHub remote, or null for any other remote. */
export function githubOwner(remoteUrl: string | null): string | null {
  const prefix = GITHUB_REMOTE_PREFIXES.find((p) => remoteUrl?.startsWith(p));
  if (!remoteUrl || !prefix) return null;
  const [owner, ...name] = remoteUrl.slice(prefix.length).replace(/\/+$/, "").replace(/(\.git)+$/, "").split("/");
  return owner && name.length === 1 && name[0] ? owner : null;
}

/** The rail dot of the Pull request section: a pull request that needs you, or one that merged. */
export function prMarker(s: State, w: Worktree): RailMarker | null {
  const pr = prOf(s, w.id);
  if (!pr) return null;
  const step = prStep(pr);
  if (step === "checks_failing" || (pr.state === "open" && pr.checks_failed > 0)) return { glyph: GLYPH.failed, tone: "failed", text: "checks failing" };
  if (step === "changes_requested") return { glyph: GLYPH.needs, tone: "needs", text: "changes requested" };
  if (step === "ready") return { glyph: GLYPH.complete, tone: "complete", text: "ready to merge" };
  return step === "merged" ? { glyph: GLYPH.complete, tone: "complete", text: "merged" } : null;
}

export function prBranchMark(s: State, w: Worktree): { tone: BranchTone; text: string } | null {
  const pr = prOf(s, w.id);
  if (!pr) return null;
  if (pr.state === "merged") return { tone: "merged", text: `#${pr.number} merged` };
  if (pr.state === "closed") return { tone: "closed", text: `#${pr.number} closed` };
  if (pr.checks_failed > 0) return { tone: "failed", text: `#${pr.number}, ${pr.checks_failed} checks failed` };
  if (pr.checks_pending > 0) return { tone: "pending", text: `#${pr.number}, ${pr.checks_pending} checks running` };
  return { tone: "open", text: `#${pr.number} open` };
}

/** GitHub's own purple for a merged pull request. The status palette has no purple, and gray would read as a draft. */
const MERGED = "#8a6fd1";

type PrTone = "open" | "draft" | "merged" | "closed" | "failing";

const PR_COLOR: Record<PrTone, string> = { open: "var(--working)", draft: "var(--fg-3)", merged: MERGED, closed: "var(--danger)", failing: "var(--danger)" };

const PR_ICON: Record<PrTone, WorktreeLink["icon"]> = { open: GitPullRequest, draft: GitPullRequestDraft, merged: GitMerge, closed: GitPullRequestClosed, failing: GitPullRequest };

function prTone(pr: PullRequest): PrTone {
  if (pr.state === "merged") return "merged";
  if (pr.state === "closed") return "closed";
  if (pr.checks_failed > 0) return "failing";
  return pr.draft ? "draft" : "open";
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

function checksFact(pr: PullRequest): { text: string; bad?: boolean } | null {
  if (pr.checks_failed > 0) return { text: `${plural(pr.checks_failed, "check")} failing`, bad: true };
  if (pr.checks_pending > 0) return { text: `${plural(pr.checks_pending, "check")} running` };
  return pr.checks_passed > 0 ? { text: "checks passing" } : null;
}

const REVIEW: Record<string, string> = { approved: "approved", changes_requested: "changes requested", review_required: "review requested" };

export function prFacts(pr: PullRequest): { text: string; bad?: boolean }[] {
  const state = pr.state === "open" && pr.draft ? "draft" : pr.state;
  const review = pr.review_decision ? (REVIEW[pr.review_decision] ?? pr.review_decision.replace(/_/g, " ")) : null;
  return [{ text: state }, checksFact(pr), review ? { text: review } : null].filter((f) => f !== null);
}

function why(pr: PullRequest, current: boolean, now: number): string {
  if (current) return `branch ${pr.head}`;
  return pr.touched_ms > 0 ? `branch ${pr.head}, here ${durationLabel(pr.touched_ms, now)} ago` : `branch ${pr.head}`;
}

/** One link for each pull request of the worktree. A pull request goes under the ticket that its branch or its title names. */
export function prLinks(s: State, w: Worktree, now = Date.now()): WorktreeLink[] {
  const branchNow = prOf(s, w.id)?.number;
  return prsOf(s, w.id).map((pr) => {
    const tone = prTone(pr);
    const current = pr.number === branchNow;
    return {
      id: `github-pr:${pr.number}`,
      label: "PR",
      icon: PR_ICON[tone],
      color: PR_COLOR[tone],
      text: `#${pr.number}`,
      title: pr.title,
      facts: prFacts(pr),
      url: pr.url,
      touchedMs: Math.max(pr.touched_ms, pr.updated_at_ms),
      tickets: pr.tickets,
      current,
      why: why(pr, current, now),
    };
  });
}

/** The next thing in the way of a pull request, checked in order: its state, then approval, then CI. */
export type PrStep = "draft" | "needs_review" | "changes_requested" | "checks_running" | "checks_failing" | "ready" | "merged" | "closed";

/** The icon of the review state, the words for the next step, and the colour that says it. */
export interface PrHead {
  step: PrStep;
  icon: WorktreeLink["icon"];
  text: string;
  tone: "quiet" | "needs" | "failed" | "done" | "merged";
}

export function prStep(pr: PullRequest): PrStep {
  if (pr.state === "merged") return "merged";
  if (pr.state === "closed") return "closed";
  if (pr.draft) return "draft";
  if (pr.review_decision === "changes_requested") return "changes_requested";
  if (pr.review_decision !== "approved") return "needs_review";
  if (pr.checks_failed > 0) return "checks_failing";
  return pr.checks_pending > 0 ? "checks_running" : "ready";
}

const stepAgo = (ms: number, now: number): string => {
  const min = Math.max(0, Math.floor((now - ms) / 60_000));
  if (min < 60) return `${Math.max(1, min)}m`;
  return min < 48 * 60 ? `${Math.floor(min / 60)}h` : `${Math.floor(min / (24 * 60))}d`;
};

/** One line, never wrapped: what the head of the Pull request section says. */
export function prHead(pr: PullRequest, now = Date.now()): PrHead {
  const step = prStep(pr);
  switch (step) {
    case "merged":
      return { step, icon: GitMerge, text: pr.updated_at_ms > 0 ? `merged ${stepAgo(pr.updated_at_ms, now)} ago` : "merged", tone: "merged" };
    case "closed":
      return { step, icon: GitPullRequestClosed, text: "closed", tone: "quiet" };
    case "draft":
      return { step, icon: GitPullRequestDraft, text: "draft", tone: "quiet" };
    case "changes_requested":
      return { step, icon: GitPullRequest, text: "changes requested", tone: "needs" };
    case "needs_review":
      return { step, icon: GitPullRequest, text: "needs review", tone: "quiet" };
    case "checks_failing":
      return { step, icon: GitPullRequest, text: `${plural(pr.checks_failed, "check")} failing`, tone: "failed" };
    case "checks_running":
      return { step, icon: GitPullRequest, text: "checks running", tone: "quiet" };
    case "ready":
      return { step, icon: GitPullRequest, text: "ready to merge", tone: "done" };
  }
}

/** The lines under the title: the review, then the checks. Each says one fact in plain words. */
export function prLines(pr: PullRequest): { text: string; tone: "needs" | "failed" | "done" | "quiet" }[] {
  const checks = pr.checks_passed + pr.checks_failed + pr.checks_pending;
  const review =
    pr.review_decision === "approved"
      ? { text: "approved", tone: "done" as const }
      : pr.review_decision === "changes_requested"
        ? { text: "changes requested", tone: "needs" as const }
        : pr.state === "open" && !pr.draft
          ? { text: "review asked", tone: "needs" as const }
          : null;
  const ci =
    checks === 0
      ? null
      : pr.checks_failed > 0
        ? { text: `${plural(pr.checks_failed, "check")} failing`, tone: "failed" as const }
        : pr.checks_pending > 0
          ? { text: `${plural(pr.checks_pending, "check")} running`, tone: "quiet" as const }
          : { text: `${plural(pr.checks_passed, "check")} pass`, tone: "done" as const };
  const merge = pr.state === "open" && pr.mergeable === "conflicting" ? { text: "conflicts with the base branch", tone: "failed" as const } : null;
  return [review, ci, merge].filter((l) => l !== null);
}
