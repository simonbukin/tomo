import { RotateCw } from "lucide-react";
import { useEffect, useState } from "react";
import type { ReviewPr } from "../../generated";
import { copyText, openExternalUrl, openWorktree } from "../../actions";
import { rpcParsed } from "../../api";
import { Button, IconButton, SkeletonRows } from "../../components/ui";
import { openMenu } from "../../contextMenu";
import { ago } from "../../previewModel";
import { reviewOpenedSchema, spawnResultSchema } from "../../schemas";
import { avatarHue } from "../../spaces";
import { failToast, getState, repoName, useStore } from "../../store";
import { forYou, initials, loadReviews, notForYou, prFacts, prTime, prTone, reviewAction, reviewBlock, reviewPrompt, reviewWorktree, WHY_LABEL, type ReviewBlock } from "./reviewModel";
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

function ReviewRow({ pr }: { pr: ReviewPr }) {
  const [busy, setBusy] = useState(false);
  const checkedOut = useStore((s) => !!reviewWorktree(s.worktrees, pr));
  const repo = useStore((s) => repoName(s, pr.repo_id));
  const action = reviewAction(pr, checkedOut);
  const browse = () => openExternalUrl(pr.url);
  const review = () => {
    if (busy || !action) return;
    setBusy(true);
    void startReview(pr).finally(() => setBusy(false));
  };
  const menu = (e: React.MouseEvent) =>
    openMenu(e, [{ label: "Open on GitHub ↗", run: browse }, ...(action ? [{ label: action, run: review }] : []), { label: "Copy link", run: () => copyText(pr.url, "link") }], "review");
  const facts = prFacts(pr).map((f) => f.text);
  const why = WHY_LABEL[pr.why];
  return (
    <div
      className="review-row"
      role="button"
      tabIndex={0}
      data-nav
      data-tone={prTone(pr)}
      data-draft={pr.draft || undefined}
      title={[pr.title, `by ${pr.author}`, why, ...facts].filter(Boolean).join("\n")}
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
      <span className="space-avatar review-avatar" data-hue={avatarHue(pr.author)} aria-hidden>
        {initials(pr.author)}
      </span>
      <span className="review-main">
        <span className="review-title">{pr.title}</span>
        <span className="review-meta">
          <span className="review-number">#{pr.number}</span>
          <span>{repo}</span>
          <span>{ago(prTime(pr))}</span>
        </span>
      </span>
      {action && (
        <Button size="sm" className="review-start" tabIndex={-1} disabled={busy} onClick={(e) => (e.stopPropagation(), review())}>
          {busy ? "Starting…" : action}
        </Button>
      )}
    </div>
  );
}

const COMMAND: Record<"login" | "missing", { text: string; command: string }> = {
  login: { text: "Log in to GitHub to see reviews", command: "gh auth login" },
  missing: { text: "Install gh to see reviews", command: "brew install gh" },
};

function Blocked({ block }: { block: ReviewBlock }) {
  if (block.kind === "other") return <p className="home-quiet">GitHub is not available{block.reason ? `: ${block.reason}` : "."}</p>;
  const { text, command } = COMMAND[block.kind];
  return (
    <p className="home-quiet review-blocked">
      {text}
      <button type="button" className="review-command" title="Copy the command" onClick={() => copyText(command, "command")}>
        {command}
      </button>
    </p>
  );
}

/** The pull requests on Home: the ones for you first, then yours that merged and the others, behind "Show N more". */
export function Reviews() {
  const list = useStore((s) => s.reviews);
  const [refreshing, setRefreshing] = useState(false);
  const [more, setMore] = useState(false);
  useEffect(() => {
    void loadReviews(false);
  }, []);
  const refresh = () => {
    if (refreshing) return;
    setRefreshing(true);
    void loadReviews(true).finally(() => setRefreshing(false));
  };
  const prs = list?.prs ?? [];
  const mine = forYou(prs);
  const rest = notForYou(prs);
  const block = list ? reviewBlock(list) : null;
  return (
    <>
      <div className="home-sec-head">
        <span className="home-sec-label">
          Pull requests for you
          {list && !block && <span className="home-sec-n">{mine.length}</span>}
        </span>
        <span className="home-sec-aside">
          {list?.available && list.reason && <span className="review-warning" title={list.reason}>{list.reason}</span>}
          {list && !block && <span className="review-updated">{refreshing ? "Updating" : `updated ${ago(list.fetched_at_ms)}`}</span>}
          <IconButton label="Refresh pull requests" onClick={refresh} disabled={refreshing} className="review-refresh" data-busy={refreshing || undefined}>
            <RotateCw className="icon" />
          </IconButton>
        </span>
      </div>
      {!list ? (
        <SkeletonRows count={3} label="Loading pull requests" className="review-skeleton" />
      ) : block ? (
        <Blocked block={block} />
      ) : (
        <>
          {mine.length === 0 && <p className="home-quiet">No pull requests need you.</p>}
          {mine.map((pr) => <ReviewRow key={`${pr.repo_id}#${pr.number}`} pr={pr} />)}
          {more && rest.map((pr) => <ReviewRow key={`${pr.repo_id}#${pr.number}`} pr={pr} />)}
          {rest.length > 0 && (
            <button type="button" className="home-more" aria-expanded={more} onClick={() => setMore(!more)}>
              {more ? "Show less" : `Show ${rest.length} more`}
            </button>
          )}
        </>
      )}
    </>
  );
}
