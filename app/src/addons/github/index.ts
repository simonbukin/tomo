import { GitPullRequest } from "lucide-react";
import { lazy } from "react";
import { setUi } from "../../store";
import type { Addon } from "../types";
import { GitHubAvatar } from "./Avatar";
import { prBranchMark, prLinks, prMarker, searchSources } from "./model";
import { PrDetail } from "./PrSection";
import { applyReviewFrame, loadReviews, reviewCount } from "./reviewModel";
import { ReviewsLoading } from "./ReviewsLoading";
import { applyGitHubFrame } from "./state";

export const github: Addon = {
  id: "github",
  label: "GitHub",
  description: "The pull request of a branch, its checks and its review state, and the pull requests of other people to review.",
  views: [
    {
      id: "reviews",
      title: "reviews",
      label: "Reviews",
      icon: GitPullRequest,
      component: lazy(() => import("./Reviews").then((m) => ({ default: m.Reviews }))),
      fallback: ReviewsLoading,
      count: reviewCount,
    },
  ],
  commands: [{ id: "reviews", label: "Open reviews", group: "Navigation", run: () => setUi({ view: "reviews" }) }],
  gitDetail: PrDetail,
  gitMarker: prMarker,
  branchMark: prBranchMark,
  worktreeLinks: prLinks,
  repoAvatar: GitHubAvatar,
  searchSources,
  onSnapshot: () => loadReviews(false),
  onFrame: (frame) => {
    applyGitHubFrame(frame);
    applyReviewFrame(frame);
  },
};
