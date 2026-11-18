import { ChevronDown, ChevronRight, RotateCw } from "lucide-react";
import { useEffect, useState } from "react";
import type { CheckState, ReviewPr } from "../../generated";
import { copyText, openExternalUrl, openWorktree } from "../../actions";
import { rpcParsed } from "../../api";
import { IconButton } from "../../components/ui";
import { useGlide } from "../../glide";
import { openMenu } from "../../contextMenu";
import { durationLabel } from "../../previewModel";
import { reviewOpenedSchema } from "../../schemas";
import { EmptyState } from "../../states";
import { failToast, repoName, useStore } from "../../store";
import { decisionLabel, loadReviews, needsYou, reviewGroups, reviewWorktree, WHY_LABEL, type ReviewGroup } from "./reviewModel";
import { ReviewsLoading } from "./ReviewsLoading";
import "./reviews.css";

type Filter = "all" | "ready";

const FILTERS: readonly { id: Filter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "ready", label: "No drafts" },
];

async function openReview(pr: ReviewPr): Promise<void> {
  try {
    const opened = await rpcParsed("review_open", reviewOpenedSchema, { repo_id: pr.repo_id, number: pr.number });
    await openWorktree(opened.worktree_id);
  } catch (e) {
    failToast(`Could not check out #${pr.number}`)(e);
  }
}

const CHECKS_LABEL: Record<CheckState, { text: string; bad: boolean }> = {
  success: { text: "", bad: false },
  failure: { text: "checks failed", bad: true },
  error: { text: "checks failed", bad: true },
  pending: { text: "checks pending", bad: false },
  expected: { text: "checks pending", bad: false },
};

function ReviewRow({ pr, multiRepo }: { pr: ReviewPr; multiRepo: boolean }) {
  const [busy, setBusy] = useState(false);
  const checkedOut = useStore((s) => !!reviewWorktree(s.worktrees, pr));
  const repo = useStore((s) => repoName(s, pr.repo_id));
  const open = () => {
    if (busy) return;
    setBusy(true);
    openReview(pr).finally(() => setBusy(false));
  };
  const menu = (e: React.MouseEvent) =>
    openMenu(e, [
      { label: checkedOut ? "go to worktree" : "check out in a worktree", run: open },
      { label: "open on GitHub", run: () => openExternalUrl(pr.url) },
      { label: "copy URL", run: () => copyText(pr.url, "URL") },
    ], "review");
  const checks = pr.checks ? CHECKS_LABEL[pr.checks] : CHECKS_LABEL.success;
  const decision = decisionLabel(pr.review_decision);
  return (
    <div className="reviews-row" data-draft={pr.draft || undefined} onClick={open} onContextMenu={menu} title={pr.url}>
      <span className="reviews-why" data-you={needsYou(pr.why) || undefined}>{WHY_LABEL[pr.why]}</span>
      <span className="reviews-title">
        <span className="reviews-number">{multiRepo ? `${repo} ` : ""}#{pr.number}</span> {pr.title}
        {pr.draft && <span className="faint"> · draft</span>}
      </span>
      <span className="reviews-author">{pr.author}</span>
      <span className="reviews-size">
        <span className="reviews-add">+{pr.additions}</span> <span className="reviews-del">−{pr.deletions}</span>
      </span>
      <span className="reviews-state">
        {decision && <span data-decision={pr.review_decision}>{decision}</span>}
        {decision && checks.text && " · "}
        {checks.text && <span data-bad={checks.bad || undefined}>{checks.text}</span>}
      </span>
      <span className="reviews-age">{pr.activity_ms > 0 ? durationLabel(pr.activity_ms) : ""}</span>
      <span className="reviews-open">{busy ? "…" : checkedOut ? "go to" : "check out"}</span>
    </div>
  );
}

function Group({ group, multiRepo }: { group: ReviewGroup; multiRepo: boolean }) {
  const [open, setOpen] = useState(group.id !== "other");
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <section className="reviews-group">
      <button type="button" className="section-label reviews-group-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Chevron className="icon" />
        {group.label}
        <span className="right">{group.prs.length}</span>
      </button>
      {open && group.prs.map((pr) => <ReviewRow key={`${pr.repo_id}#${pr.number}`} pr={pr} multiRepo={multiRepo} />)}
    </section>
  );
}

export function Reviews() {
  const list = useStore((s) => s.reviews);
  const [filter, setFilter] = useState<Filter>("all");
  const [refreshing, setRefreshing] = useState(false);
  const segments = useGlide<HTMLSpanElement>(".seg-active");
  useEffect(() => {
    loadReviews(false);
  }, []);
  const refresh = () => {
    setRefreshing(true);
    loadReviews(true).finally(() => setRefreshing(false));
  };
  const prs = list?.prs ?? [];
  const groups = reviewGroups(prs, filter === "all");
  const multiRepo = new Set(prs.map((p) => p.repo_id)).size > 1;
  const waiting = prs.filter((p) => needsYou(p.why)).length;
  return (
    <div className="reviews">
      <div className="reviews-bar">
        <span className="segmented" ref={segments}>
          <span className="glide" aria-hidden />
          {FILTERS.map((f) => (
            <button key={f.id} className={`seg${filter === f.id ? " seg-active" : ""}`} onClick={() => setFilter(f.id)}>{f.label}</button>
          ))}
        </span>
        <span className="faint">{waiting > 0 ? `${waiting} need you` : ""}</span>
        {list?.available && list.reason && <span className="reviews-warning" title={list.reason}>{list.reason}</span>}
        <span className="reviews-bar-end">
          {list && <span className="faint">updated {durationLabel(list.fetched_at_ms)} ago</span>}
          <IconButton label="Refresh" onClick={refresh} disabled={refreshing}>
            <RotateCw className="icon" />
          </IconButton>
        </span>
      </div>
      {!list ? (
        <ReviewsLoading />
      ) : !list.available ? (
        <EmptyState title="GitHub is not available." detail={list.reason ?? undefined} />
      ) : groups.length === 0 ? (
        <EmptyState title="Nothing to review." detail="Tomo lists the open pull requests of other people in your GitHub repositories." />
      ) : (
        groups.map((g) => <Group key={g.id} group={g} multiRepo={multiRepo} />)
      )}
    </div>
  );
}
