import type { ReviewDecision, ReviewList, ReviewPr, ReviewWhy } from "../../generated";
import { rpcParsed } from "../../api";
import { reviewListSchema } from "../../schemas";
import { failQuietly, setState, type State } from "../../store";
import type { Frame, Worktree } from "../../types";

declare module "../../store" {
  interface State {
    /** The last review list. The GitHub addon declares this key and is its only writer. */
    reviews?: ReviewList;
  }
}

export type ReviewGroupId = "todo" | "waiting" | "approved" | "other";

export interface ReviewGroup {
  id: ReviewGroupId;
  label: string;
  prs: ReviewPr[];
}

const GROUP_OF: Record<ReviewWhy, ReviewGroupId> = {
  requested: "todo",
  new_commits: "todo",
  team_requested: "todo",
  approved: "approved",
  reviewed: "waiting",
  other: "other",
};

const GROUPS: readonly { id: ReviewGroupId; label: string }[] = [
  { id: "todo", label: "to do" },
  { id: "waiting", label: "waiting for others" },
  { id: "approved", label: "approved" },
  { id: "other", label: "everything else" },
];

export const WHY_LABEL: Record<ReviewWhy, string> = {
  requested: "asked you",
  new_commits: "new commits",
  team_requested: "asked your team",
  approved: "",
  reviewed: "",
  other: "",
};

export const needsYou = (why: ReviewWhy): boolean => why === "requested" || why === "new_commits";

export const reviewCount = (s: State): number => s.reviews?.prs.filter((p) => needsYou(p.why)).length ?? 0;

export const reviewGroups = (prs: readonly ReviewPr[], drafts: boolean): ReviewGroup[] =>
  GROUPS.map((g) => ({ ...g, prs: prs.filter((p) => GROUP_OF[p.why] === g.id && (drafts || !p.draft)) })).filter((g) => g.prs.length > 0);

export const reviewWorktree = (worktrees: readonly Worktree[], pr: ReviewPr): Worktree | undefined =>
  worktrees.find((w) => w.exists && w.repo_id === pr.repo_id && w.branch === pr.branch);

const DECISION_LABEL: Record<ReviewDecision, string> = { approved: "approved", changes_requested: "changes requested", review_required: "" };

export const decisionLabel = (decision: ReviewDecision | null): string => (decision ? DECISION_LABEL[decision] : "");

export const setReviews = (reviews: ReviewList): void => setState({ reviews });

export function loadReviews(refresh: boolean): Promise<void> {
  return rpcParsed("review_list", reviewListSchema, { refresh }).then(setReviews).catch(failQuietly("review_list"));
}

export function applyReviewFrame(frame: Frame): void {
  if (frame.event === "reviews_changed") setReviews((frame.data as { reviews: ReviewList }).reviews);
}
