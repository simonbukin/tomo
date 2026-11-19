import { ChevronDown, ChevronRight, ExternalLink, GitMerge, GitPullRequest, GitPullRequestDraft, Play, RotateCw } from "lucide-react";
import { useEffect, useState } from "react";
import type { ReviewPr } from "../../generated";
import { copyText, openExternalUrl, openWorktree } from "../../actions";
import { rpcParsed } from "../../api";
import { IconButton, SkeletonRows } from "../../components/ui";
import { openMenu } from "../../contextMenu";
import { ago } from "../../previewModel";
import { reviewOpenedSchema, spawnResultSchema } from "../../schemas";
import { failToast, getState, repoName, useStore } from "../../store";
import { loadReviews, needsYou, prFacts, prTime, prTone, reviewGroups, reviewPrompt, reviewWorktree, WHY_LABEL, type ReviewGroup } from "./reviewModel";
import "./reviews.css";

const liveAgentIn = (worktreeId: string): boolean => Object.values(getState().agents).some((a) => a.worktree_id === worktreeId && a.state !== "exited" && a.state !== "dead");

/**
 * A space on the branch of the pull request, then an agent in it with a review prompt. `review_open` makes or finds
 * the worktree and brings its branch up to date; it starts no agent. A space where an agent runs already only opens.
 */
async function startReview(pr: ReviewPr): Promise<void> {
  try {
    const opened = await rpcParsed("review_open", reviewOpenedSchema, { repo_id: pr.repo_id, number: pr.number });
    if (!opened.created && liveAgentIn(opened.worktree_id)) return openWorktree(opened.worktree_id);
    const spawned = await rpcParsed("agent_spawn", spawnResultSchema, { kind: "claude", worktree_id: opened.worktree_id, cwd: null, tab_id: null, split_from: null, resume: null, new_tab: true, extra_args: [reviewPrompt(pr)] });
    await openWorktree(opened.worktree_id, spawned.pane.id);
  } catch (e) {
    failToast(`Could not start a review of #${pr.number}`)(e);
  }
}

const ICON = { open: GitPullRequest, draft: GitPullRequestDraft, merged: GitMerge };

function ReviewRow({ pr, multiRepo }: { pr: ReviewPr; multiRepo: boolean }) {
  const [busy, setBusy] = useState(false);
  const checkedOut = useStore((s) => !!reviewWorktree(s.worktrees, pr));
  const repo = useStore((s) => repoName(s, pr.repo_id));
  const merged = pr.why === "merged";
  const mine = pr.why === "mine";
  const Icon = merged ? ICON.merged : pr.draft ? ICON.draft : ICON.open;
  const browse = () => openExternalUrl(pr.url);
  const review = () => {
    if (busy || merged) return;
    setBusy(true);
    void startReview(pr).finally(() => setBusy(false));
  };
  const action = checkedOut ? "go to space" : mine ? "fix in a space" : "review in a space";
  const menu = (e: React.MouseEvent) =>
    openMenu(e, [{ label: "open on GitHub", run: browse }, ...(merged ? [] : [{ label: action, run: review }]), { label: "copy link", run: () => copyText(pr.url, "link") }], "review");
  const why = WHY_LABEL[pr.why];
  return (
    <div
      className="review-row"
      role="button"
      tabIndex={0}
      data-nav
      data-tone={prTone(pr)}
      data-draft={pr.draft || undefined}
      title={`${pr.title}\n${pr.url}\n↵ open on GitHub${merged ? "" : ` · r ${action}`}`}
      onClick={browse}
      onContextMenu={menu}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget || e.metaKey || e.ctrlKey || e.altKey) return;
        if (e.key === "Enter") browse();
        else if (e.key === "r") review();
        else return;
        e.preventDefault();
      }}
    >
      <Icon className="icon review-icon" aria-hidden />
      <span className="review-main">
        <span className="review-title">{pr.title}</span>
        <span className="review-meta">
          {multiRepo && <span>{repo}</span>}
          <span className="review-number">#{pr.number}</span>
          {!mine && !merged && <span>{pr.author}</span>}
          {why && <span className="review-why" data-you={needsYou(pr.why) || undefined}>{why}</span>}
          <span className="review-size">
            <span className="review-add">+{pr.additions}</span> <span className="review-del">−{pr.deletions}</span>
          </span>
        </span>
      </span>
      <span className="review-facts">
        {prFacts(pr).map((f) => (
          <span key={f.text} className="review-fact" data-tone={f.tone}>
            {f.text}
          </span>
        ))}
      </span>
      <span className="review-age">{ago(prTime(pr))}</span>
      <span className="review-actions">
        <IconButton label="Open on GitHub" tabIndex={-1} onClick={(e) => { e.stopPropagation(); browse(); }}>
          <ExternalLink className="icon" />
        </IconButton>
        {!merged && (
          <IconButton label={busy ? "Starting…" : `${action[0].toUpperCase()}${action.slice(1)}`} tabIndex={-1} disabled={busy} className="review-start" onClick={(e) => { e.stopPropagation(); review(); }}>
            <Play className="icon" />
          </IconButton>
        )}
      </span>
    </div>
  );
}

function Group({ group, multiRepo }: { group: ReviewGroup; multiRepo: boolean }) {
  const [open, setOpen] = useState(!group.closed);
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <div className="review-group" data-group={group.id}>
      <button type="button" className="review-group-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Chevron className="icon" />
        {group.label}
        <span className="review-group-count">{group.prs.length}</span>
      </button>
      {open && group.prs.map((pr) => <ReviewRow key={`${pr.repo_id}#${pr.number}`} pr={pr} multiRepo={multiRepo} />)}
    </div>
  );
}

/** The pull requests on Home: the ones that need your review, yours, yours that merged, and the others, closed. */
export function Reviews() {
  const list = useStore((s) => s.reviews);
  const [refreshing, setRefreshing] = useState(false);
  useEffect(() => {
    void loadReviews(false);
  }, []);
  const refresh = () => {
    if (refreshing) return;
    setRefreshing(true);
    void loadReviews(true).finally(() => setRefreshing(false));
  };
  const prs = list?.prs ?? [];
  const groups = reviewGroups(prs);
  const multiRepo = new Set(prs.map((p) => p.repo_id)).size > 1;
  return (
    <>
      <div className="section-label home-sec-head">
        <span className="home-sec-label">pull requests</span>
        <span className="right home-sec-aside">
          {list?.available && list.reason && <span className="review-warning" title={list.reason}>{list.reason}</span>}
          {groups.length > 0 && <span className="review-keys">↵ open · r review</span>}
          {list && <span className="review-updated">{refreshing ? "updating" : `updated ${ago(list.fetched_at_ms)}`}</span>}
          <IconButton label="Refresh pull requests" onClick={refresh} disabled={refreshing} className="review-refresh" data-busy={refreshing || undefined}>
            <RotateCw className="icon" />
          </IconButton>
        </span>
      </div>
      {!list ? (
        <SkeletonRows count={3} label="loading pull requests" />
      ) : !list.available ? (
        <p className="home-quiet">GitHub is not available{list.reason ? `: ${list.reason}` : "."}</p>
      ) : groups.length === 0 ? (
        <p className="home-quiet">No pull requests need you.</p>
      ) : (
        groups.map((g) => <Group key={g.id} group={g} multiRepo={multiRepo} />)
      )}
    </>
  );
}

