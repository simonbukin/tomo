import { Suspense, useEffect, useMemo, useState, type ReactNode } from "react";
import { homeSections, homeSince } from "./addons";
import { activityView } from "./activityKinds";
import { fetchActivity } from "./activityFetch";
import { homeSectionId, openExternalUrl, openWorktree, showHomeSection } from "./actions";
import { ago } from "./previewModel";
import { SpaceAvatar } from "./SpaceAvatar";
import { closedSpaces, machineOf } from "./spaces";
import { StateMark } from "./StateMark";
import { awayFor, sinceOnReturn, sinceStart, sinceYouLeft, type SinceItem, type SinceTarget } from "./sinceYouLeft";
import { getState, repoName, useStore } from "./store";
import type { Status } from "./glyphs";
import type { Worktree } from "./types";

/** The lines that show before `Show N more`. */
const LINES_SHOWN = 5;

const COUNT_WORDS: readonly { status: Status; word: string }[] = [
  { status: "needs", word: "need you" },
  { status: "failed", word: "failed" },
  { status: "done", word: "finished" },
];

/** Closed spaces that Home offers to reopen. */
const REOPEN_SHOWN = 6;

function go(target: SinceTarget | null): void {
  if (!target) return;
  if (target.kind === "space") void openWorktree(target.worktreeId, target.paneId ?? undefined);
  else if (target.kind === "url") openExternalUrl(target.url);
  else showHomeSection(target.id);
}

/** A section of Home: a head with a label and an aside, then its rows. `id` is the anchor of `showHomeSection`. */
export function HomeSection({ id, label, aside, children, className }: { id: string; label: ReactNode; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section id={homeSectionId(id)} className={`home-sec${className ? ` ${className}` : ""}`} data-flip={`sec:${id}`}>
      <div className="home-sec-head">
        <span className="home-sec-label">{label}</span>
        {aside && <span className="home-sec-aside">{aside}</span>}
      </div>
      {children}
    </section>
  );
}

/**
 * The start of the summary. It is fixed while Home shows, so a line does not leave while a person reads it. It moves
 * when the window comes back after an absence. `setUi` sets the next one when the person leaves Home; a filter that
 * hides this overview does not.
 */
function useSince(): number {
  const [since, setSince] = useState(() => sinceStart(getState().ui.homeSeenMs, Date.now()));
  useEffect(() => {
    const back = () => setSince((current) => sinceOnReturn(current, getState().ui.homeSeenMs, Date.now()));
    window.addEventListener("focus", back);
    return () => window.removeEventListener("focus", back);
  }, []);
  return since;
}

function SinceRow({ item }: { item: SinceItem }) {
  const space = useStore((s) => (item.worktreeId ? (s.worktrees.find((w) => w.id === item.worktreeId)?.name ?? null) : null));
  return (
    <button type="button" className="since-row" data-nav data-status={item.status} disabled={!item.go} title={item.detail ?? undefined} onClick={() => go(item.go)}>
      <StateMark mark={item.status} />
      <span className="since-text">
        {item.text}
        {item.detail && <span className="since-detail"> {item.detail}</span>}
      </span>
      <span className="since-where">{space}</span>
      <span className="since-age">{ago(item.atMs)}</span>
    </button>
  );
}

function SinceSection() {
  const since = useSince();
  const [all, setAll] = useState(false);
  const attention = useStore((s) => s.attention);
  const agents = useStore((s) => s.agents);
  const activity = useStore((s) => s.activity);
  const extra = useStore((s) => homeSince(s, since));
  useEffect(() => {
    void fetchActivity(null);
  }, []);
  const { now, since: news } = useMemo(
    () => sinceYouLeft({ sinceMs: since, attention, agents: Object.values(agents), activity, rule: activityView, extra }),
    [since, attention, agents, activity, extra],
  );
  const away = awayFor(since, Date.now());
  const lines = [...now, ...news];
  const shown = all ? lines : lines.slice(0, LINES_SHOWN);
  const counts = COUNT_WORDS.map((c) => ({ ...c, n: now.filter((i) => i.status === c.status).length })).filter((c) => c.n > 0);
  const aside = (
    <>
      {counts.map((c) => (
        <span key={c.status} className="since-count" data-status={c.status}>
          {c.n} {c.word}
        </span>
      ))}
      {news.length > 0 && <span className="since-count since-new">{news.length} new</span>}
    </>
  );
  return (
    <HomeSection id="since" className="home-card-sec" label={<>Since you left <span className="home-sec-when">{away === "now" ? "just now" : `${away} ago`}</span></>} aside={aside}>
      {lines.length === 0 && <p className="home-quiet">Nothing new since you left.</p>}
      {shown.map((item) => <SinceRow key={item.key} item={item} />)}
      {lines.length > LINES_SHOWN && (
        <button type="button" className="home-more" onClick={() => setAll(!all)}>
          {all ? "Show less" : `Show ${lines.length - LINES_SHOWN} more`}
        </button>
      )}
    </HomeSection>
  );
}

function ReopenChip({ w }: { w: Worktree }) {
  const where = useStore((s) => (w.kind === "loose" ? (machineOf(w.id) ?? "space") : repoName(s, w.repo_id)));
  return (
    <button type="button" className="reopen-chip" data-nav title={w.path} onClick={() => void openWorktree(w.id)}>
      <SpaceAvatar w={w} />
      <span className="reopen-chip-name">{w.name}</span>
      <span className="reopen-chip-where">{where}</span>
      <span className="reopen-chip-age">{w.last_active_ms ? ago(w.last_active_ms) : ""}</span>
    </button>
  );
}

/** The most recently used closed spaces, one click to reopen. With none closed, nothing shows. */
export function ReopenSection() {
  const worktrees = useStore((s) => s.worktrees);
  const closed = useMemo(() => closedSpaces(worktrees), [worktrees]);
  if (closed.length === 0) return null;
  return (
    <HomeSection id="reopen" label="Reopen">
      <div className="reopen-grid">{closed.slice(0, REOPEN_SHOWN).map((w) => <ReopenChip key={w.id} w={w} />)}</div>
    </HomeSection>
  );
}

/** The top of the All view: what happened since you left, beside the sections of addons, such as pull requests. */
export function HomeOverview() {
  const sections = homeSections();
  return (
    <div className="home-overview" data-addons={sections.length > 0 || undefined}>
      <SinceSection />
      {sections.map((section) => (
        <div key={section.id} id={homeSectionId(section.id)} className="home-sec home-card-sec home-addon-sec">
          <Suspense fallback={null}>
            <section.component />
          </Suspense>
        </div>
      ))}
    </div>
  );
}
