import { useEffect, useMemo, useRef, useState } from "react";
import { z } from "zod";
import { rpc, rpcParsed } from "./api";
import { agentSessionSchema, processInfoSchema } from "./schemas";
import { openMenu } from "./contextMenu";
import { SkeletonRows, Tooltip } from "./components/ui";
import { focusPane, spawnAgent } from "./actions";
import { needsMeItem } from "./activityModel";
import { changesFailedOf, changesOf, loadChanges } from "./changes";
import { CHANGE_LETTER, CHANGES_FAILURE_TEXT, changesText, remoteOf, splitPath } from "./changesModel";
import { openDiff } from "./editor/editor";
import { fileMenu } from "./menus";
import { ProcessIcon } from "./ProcessIcon";
import { processRows } from "./processRows";
import { ReviewSection } from "./ReviewSection";
import { useFlip } from "./useFlip";
import { InspectorHead } from "./shell/TopStrip";
import { InspectorSection, ReviewFocusContext } from "./sections";
import type { ReviewFocus } from "./sectionState";
import { failQuietly, failToast, getState, useStore } from "./store";
import { gitDetails, inspectorSections } from "./addons";
import { ago } from "./previewModel";
import type { AgentPresence, AgentSession, AttentionItem, Id, ProcessInfo, RightSection, Worktree } from "./types";

const GIT_POLL_MS = 10_000;

/** The newest checkpoint of the worktree that still waits for the person. */
const pendingReview = (attention: AttentionItem[], agents: AgentPresence[], worktreeId: Id): AttentionItem | null =>
  attention.filter((a) => a.worktree_id === worktreeId && a.kind === "checkpoint" && needsMeItem(a, agents)).sort((a, b) => b.created_at_ms - a.created_at_ms)[0] ?? null;

/** While a review waits, the sections that the person opened for it. A new review starts with all of them closed. */
function useReviewFocus(reviewId: Id | null): ReviewFocus | null {
  const [opened, setOpened] = useState<{ id: Id | null; sections: RightSection[] }>({ id: null, sections: [] });
  const sections = opened.id === reviewId ? opened.sections : [];
  return useMemo(
    () => (reviewId ? { opened: sections, toggle: (id, open) => setOpened({ id: reviewId, sections: open ? [...sections, id] : sections.filter((x) => x !== id) }) } : null),
    [reviewId, sections],
  );
}

/**
 * Git status and the changed files, now and every few seconds, and again whenever the line counts move. A folder
 * outside git is not asked again until its status changes.
 */
function useGitPoll(w: Worktree): void {
  const g = w.git;
  useEffect(() => {
    const summary = () => rpc("git_summary", { worktree_id: w.id }).catch(failQuietly("git_summary"));
    summary();
    const t = window.setInterval(() => {
      summary();
      if (w.exists && changesFailedOf(getState(), w.id) !== "not-git") void loadChanges(w.id);
    }, GIT_POLL_MS);
    return () => window.clearInterval(t);
  }, [w.id, w.exists]);
  useEffect(() => {
    if (w.exists) void loadChanges(w.id);
  }, [w.id, w.exists, g?.files_changed, g?.untracked, g?.insertions, g?.deletions, g?.head]);
}

export function RightSidebar({ worktree }: { worktree: Worktree }) {
  const section = useStore((s) => s.ui.rightSection);
  const review = useStore((s) => pendingReview(s.attention, Object.values(s.agents), worktree.id));
  const focus = useReviewFocus(review?.id ?? null);
  const ref = useRef<HTMLElement>(null);
  useGitPoll(worktree);
  useEffect(() => {
    if (section) ref.current?.querySelector(`[data-section="${section}"]`)?.scrollIntoView({ block: "nearest" });
  }, [section]);
  return (
    <aside className="rightbar panel" ref={ref}>
      <InspectorHead />
      <div className="rightbar-scroll">
        <ReviewFocusContext.Provider value={focus}>
          {review && <ReviewSection key={review.id} worktree={worktree} item={review} />}
          <GitSection w={worktree} />
          {inspectorSections().map(({ id, component: Section }) => <Section key={id} worktree={worktree} />)}
          <ChangesSection w={worktree} />
          <ProcessSection w={worktree} />
          <SessionsSection w={worktree} />
        </ReviewFocusContext.Provider>
      </div>
    </aside>
  );
}

function Counts({ insertions, deletions }: { insertions: number; deletions: number }) {
  return (
    <span className="panel-counts">
      {insertions > 0 && <span className="ins">+{insertions}</span>}
      {deletions > 0 && <span className="del">−{deletions}</span>}
    </span>
  );
}

function Upstream({ upstream, ahead, behind }: { upstream: string; ahead: number; behind: number }) {
  return (
    <span className="mono" title={upstream}>
      {remoteOf(upstream)}
      {ahead > 0 && <span className="git-ahead"> ↑{ahead}</span>}
      {behind > 0 && <span className="git-behind"> ↓{behind}</span>}
    </span>
  );
}

function GitSection({ w }: { w: Worktree }) {
  const g = w.git;
  const value = g && (g.insertions > 0 || g.deletions > 0) ? <Counts insertions={g.insertions} deletions={g.deletions} /> : g && !g.dirty ? <span className="panel-dim">clean</span> : null;
  return (
    <InspectorSection id="git" value={value}>
      <div className="panel-grid">
        <span className="panel-label">branch</span>
        <span className="mono">{w.detached ? `detached ${w.head.slice(0, 7)}` : (w.branch ?? "none")}</span>
        {g?.upstream && (
          <>
            <span className="panel-label">upstream</span>
            <Upstream upstream={g.upstream} ahead={g.ahead ?? 0} behind={g.behind ?? 0} />
          </>
        )}
        {g && (
          <>
            <span className="panel-label">changes</span>
            <span>{changesText(g.files_changed, g.untracked)}</span>
          </>
        )}
        {g && g.conflicts > 0 && (
          <>
            <span className="panel-label">conflicts</span>
            <span className="git-conflicts">{g.conflicts}</span>
          </>
        )}
      </div>
      {!g && <p className="panel-empty">{w.exists ? "No status yet" : "The worktree folder is missing"}</p>}
      {gitDetails().map(({ id, component: Detail }) => <Detail key={id} worktree={w} />)}
    </InspectorSection>
  );
}

function ChangesSection({ w }: { w: Worktree }) {
  const files = useStore((s) => changesOf(s, w.id));
  const failed = useStore((s) => changesFailedOf(s, w.id));
  return (
    <InspectorSection id="changes" value={files && files.length > 0 ? files.length : null}>
      {files === null && failed && <p className="panel-empty">{CHANGES_FAILURE_TEXT[failed]}</p>}
      {files === null && !failed && w.exists && <SkeletonRows count={3} className="compact" label="reading changes" />}
      {files?.length === 0 && <p className="panel-empty">No changes</p>}
      {files?.map((f) => {
        const { letter, tone } = CHANGE_LETTER[f.change];
        const { name, folder } = splitPath(f.path);
        return (
          <button key={f.path} type="button" className="panel-row change-row" onClick={() => void openDiff(w.id, f.path)} onContextMenu={(e) => openMenu(e, fileMenu(w, f.path), "file")}>
            <span className="change-letter" data-tone={tone}>{letter}</span>
            <span className="change-path">
              <span className="change-name">{name}</span>
              {folder && <span className="change-folder"> {folder}</span>}
            </span>
            <Counts insertions={f.insertions} deletions={f.deletions} />
          </button>
        );
      })}
    </InspectorSection>
  );
}

function ProcessSection({ w }: { w: Worktree }) {
  const count = useStore((s) => s.resources[w.id]?.process_count ?? 0);
  return (
    <InspectorSection id="processes" value={count > 0 ? count : null}>
      <ProcessList w={w} />
    </InspectorSection>
  );
}

/** Mounted only while the section is open, so a closed section asks for no process list. */
function ProcessList({ w }: { w: Worktree }) {
  const [procs, setProcs] = useState<ProcessInfo[] | null>(null);
  useEffect(() => {
    setProcs(null);
    const load = () => rpcParsed("ps", z.array(processInfoSchema), { worktree_id: w.id }).then(setProcs).catch(failQuietly("ps"));
    load();
    const t = window.setInterval(load, 3000);
    return () => window.clearInterval(t);
  }, [w.id]);
  const rows = processRows(procs ?? []);
  const list = useRef<HTMLDivElement>(null);
  useFlip(list, [rows.map((r) => r.pid).join(",")]);
  const kill = (pid: number) => rpc("process_kill_tree", { pid }).catch(failToast("Kill failed"));
  const menu = (p: (typeof rows)[number]) => [{ label: `Stop ${p.name} and its children`, run: () => void kill(p.pid) }];
  return (
    <>
      {procs === null && <SkeletonRows count={2} className="compact" label="reading processes" />}
      {procs?.length === 0 && <p className="panel-empty">Nothing running</p>}
      <div className="proc-flat" ref={list}>
        {rows.map((p) => (
          <Tooltip key={p.pid} content={<span className="mono">{p.cmd}</span>} side="left">
            <div data-flip={p.pid} className="panel-row proc-flat-row" onContextMenu={p.killable ? (e) => openMenu(e, menu(p), "process") : undefined}>
              <span className="proc-flat-name">
                <span className="mono">{p.name}</span>
                {p.from && <span className="proc-from"> from {p.from}</span>}
              </span>
              <span className="proc-num">{p.cpu}</span>
              <span className="proc-num proc-pid">{p.pid}</span>
            </div>
          </Tooltip>
        ))}
      </div>
    </>
  );
}

export type SessionRow = { session: AgentSession; paneId: Id | null };

const sessionRows = (sessions: AgentSession[], live: AgentPresence[]): SessionRow[] =>
  sessions.map((session) => ({ session, paneId: live.find((a) => a.kind === session.kind && a.session_ref === session.id)?.pane_id ?? null }));

/** Claude and Codex conversations that started in this worktree, read from the agents' own stores. */
function SessionsSection({ w }: { w: Worktree }) {
  const [items, setItems] = useState<AgentSession[] | null>(null);
  const live = useStore((s) => Object.values(s.agents).filter((a) => a.worktree_id === w.id && a.session_ref));
  const liveKey = live.map((a) => a.session_ref).join(",");
  useEffect(() => {
    setItems(null);
    if (!w.exists) return;
    const load = () => rpcParsed("session_list", z.array(agentSessionSchema), { worktree_id: w.id, limit: 8 }).then(setItems).catch(() => setItems([]));
    load();
    const t = window.setInterval(load, 30_000);
    return () => window.clearInterval(t);
  }, [w.id, w.exists, liveKey]);
  const rows = sessionRows(items ?? [], live);
  return (
    <InspectorSection id="sessions" value={rows.length > 0 ? rows.length : null}>
      {items === null && w.exists && <SkeletonRows count={2} className="compact" label="looking for sessions" />}
      {items?.length === 0 && <p className="panel-empty">No agent sessions started here</p>}
      {rows.map(({ session: s, paneId }) => (
        <Tooltip key={`${s.kind}-${s.id}`} content={`${s.turns} turns. ${paneId ? "Go to its tab." : "Resume it in a new tab."}`} side="left">
          <button
            type="button"
            className="panel-row session-flat-row"
            onClick={() => (paneId ? void focusPane(paneId) : spawnAgent(s.kind, w.id, { resume: s.id }))}
          >
            <ProcessIcon agent={s.kind} size={12} />
            <span className="session-flat-title">{s.title ?? s.id.slice(0, 8)}</span>
            <span className="panel-dim">{paneId ? "running" : ago(s.updated_at_ms)}</span>
          </button>
        </Tooltip>
      ))}
    </InspectorSection>
  );
}

export type { Id };
