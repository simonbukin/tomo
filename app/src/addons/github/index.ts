import { lazy } from "react";
import { showHomeSection } from "../../actions";
import type { Addon } from "../types";
import { GitHubAvatar } from "./Avatar";
import { prBranchMark, prLinks, prMarker, searchSources } from "./model";
import { PrDetail } from "./PrSection";
import { applyReviewFrame, loadReviews, reviewNews } from "./reviewModel";
import { applyGitHubFrame } from "./state";

export const github: Addon = {
  id: "github",
  label: "GitHub",
  description: "The pull request of a branch, its checks and its review state, and the pull requests to review and your own on Home.",
  homeSections: [{ id: "reviews", component: lazy(() => import("./Reviews").then((m) => ({ default: m.Reviews }))) }],
  homeSince: (s, sinceMs) => reviewNews(s.reviews, s.activity, sinceMs),
  commands: [{ id: "reviews", label: "Pull requests to review", group: "Navigation", run: () => showHomeSection("reviews") }],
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
