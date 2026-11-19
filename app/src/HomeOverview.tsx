import { Download, Plus, RotateCcw } from "lucide-react";
import { Suspense, useEffect, useMemo, useState, type ReactNode } from "react";
import { z } from "zod";
import { homeSections, homeSince } from "./addons";
import { activityView } from "./activityKinds";
import { fetchActivity } from "./activityFetch";
import { homeSectionId, openExternalUrl, openWorktree, showHomeSection } from "./actions";
import { rpcParsed } from "./api";
import { IconButton } from "./components/ui";
import { machineSpaces } from "./homeScope";
import { MACHINE_STATUS, STATE_TEXT } from "./machineText";
import { ago } from "./previewModel";
import { scannedSessionSchema } from "./schemas";
import { SpaceAvatar } from "./SpaceAvatar";
import { closedSpaces, machineOf } from "./spaces";
import { StateMark, WorktreeMark } from "./StateMark";
import { sinceLabel, sinceOnReturn, sinceStart, sinceYouLeft, type SinceItem, type SinceTarget } from "./sinceYouLeft";
import { getState, queryContext, repoName, setState, useStore } from "./store";
import { agentMark, dotClass, STATUS_LABEL, type Status } from "./glyphs";
import { worktreeLead } from "./homeQuery";
import { openMenu } from "./contextMenu";
import { worktreeMenu } from "./menus";
import { branchText } from "./rowModel";
import { WorktreeLinks } from "./WorktreeLines";
import { KIND_LABEL, type Machine, type Worktree } from "./types";

/** The lines that show before `show all`. */
const LINES_SHOWN = 6;

const COUNT_WORDS: readonly { status: Status; word: string }[] = [
  { status: "needs", word: "need you" },
  { status: "failed", word: "failed" },
  { status: "done", word: "finished" },
];

/** Closed spaces that show before `all closed spaces`. */
const REOPEN_SHOWN = 6;

const SCAN_LIMIT = 300;

function go(target: SinceTarget | null): void {
  if (!target) return;
  if (target.kind === "space") void openWorktree(target.worktreeId, target.paneId ?? undefined);
  else if (target.kind === "url") openExternalUrl(target.url);
  else showHomeSection(target.id);
}

/** A section of Home: a label row, then its rows. `id` is the anchor of `showHomeSection`. */
export function HomeSection({ id, label, aside, children }: { id: string; label: ReactNode; aside?: ReactNode; children: ReactNode }) {
  return (
    <section id={homeSectionId(id)} className="home-sec" data-flip={`sec:${id}`}>
      <div className="section-label home-sec-head">
        <span className="home-sec-label">{label}</span>
        {aside && <span className="right home-sec-aside">{aside}</span>}
      </div>
      {children}
    </section>
  );
}

/**
 * The start of the summary. It is fixed while Home shows, so a line does not leave while a person reads it. It moves
 * when the window comes back after an absence. `setUi` sets the next one when the person leaves Home; a search
 * that hides this overview does not.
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
    <button type="button" className="since-row" data-nav data-status={item.status} disabled={!item.go} onClick={() => go(item.go)}>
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
  const mark = sinceLabel(since, Date.now());
  const lines = [...now, ...news];
  const shown = all ? lines : lines.slice(0, LINES_SHOWN);
  const counts = COUNT_WORDS.map((c) => ({ ...c, n: now.filter((i) => i.status === c.status).length })).filter((c) => c.n > 0);
  const aside = (
    <>
      {counts.map((c) => (
        <span key={c.status} className="since-count" data-status={c.status}>
          <StateMark mark={c.status} hidden />
          {c.n} {c.word}
        </span>
      ))}
      {news.length > 0 && <span className="since-count">{news.length} new</span>}
    </>
  );
  return (
    <HomeSection id="since" label={<>since you left <span className="home-sec-when">{mark}</span></>} aside={aside}>
      {lines.length === 0 && <p className="home-quiet">Nothing new since {mark}.</p>}
      {shown.map((item) => <SinceRow key={item.key} item={item} />)}
      {lines.length > LINES_SHOWN && (
        <button type="button" className="link home-more" onClick={() => setAll(!all)}>
          {all ? "show less" : `show ${lines.length - LINES_SHOWN} more`}
        </button>
      )}
    </HomeSection>
  );
}

function MachineLabel({ machine, open }: { machine: Machine | null; open: number }) {
  const down = machine && machine.state !== "connected";
  return (
    <div className="home-machine" data-down={down ? "" : undefined}>
      {machine && <span className={dotClass(MACHINE_STATUS[machine.state])} aria-label={STATE_TEXT[machine.state]} />}
      <span className="home-machine-name">{machine?.name ?? "this Mac"}</span>
      {down && <span className="home-machine-state">{STATE_TEXT[machine.state]}</span>}
      <span className="home-machine-count">{open > 0 ? `${open} open` : ""}</span>
      <IconButton label={machine ? `New space on ${machine.name}` : "New space"} disabled={!!down} onClick={() => setState({ dialog: { kind: "new-space", mode: "loose", machine: machine?.name ?? null } })}>
        <Plus className="icon" />
      </IconButton>
    </div>
  );
}

/** One line for an open space: its avatar with the lead mark, the name, where it is, what its lead agent does, and its links. */
function SpaceLine({ w }: { w: Worktree }) {
  const where = useStore((s) => [w.kind === "loose" ? null : repoName(s, w.repo_id), branchText(w) || null].filter(Boolean).join(" · "));
  const lead = useStore((s) => worktreeLead(w, queryContext(s)));
  const status = lead && agentMark(lead);
  const doing = lead && status ? `${KIND_LABEL[lead.kind]} ${STATUS_LABEL[status]}` : "";
  const open = () => void openWorktree(w.id);
  return (
    <div
      className="space-line"
      role="button"
      tabIndex={0}
      data-nav
      data-status={status ?? undefined}
      title={w.path}
      onClick={open}
      onKeyDown={(e) => e.key === "Enter" && e.target === e.currentTarget && open()}
      onContextMenu={(e) => openMenu(e, worktreeMenu(w), "worktree")}
    >
      <SpaceAvatar w={w} badge={<WorktreeMark w={w} />} />
      <span className="space-line-name">{w.name}</span>
      <span className="space-line-where">{where}</span>
      <span className="space-line-doing">{doing}</span>
      <span className="space-line-links">
        <WorktreeLinks w={w} />
      </span>
      <span className="space-line-age">{w.last_active_ms ? ago(w.last_active_ms) : ""}</span>
    </div>
  );
}

function SpacesSection() {
  const worktrees = useStore((s) => s.worktrees);
  const machines = useStore((s) => s.machines);
  const agents = useStore((s) => s.agents);
  const hidden = useStore((s) => s.ui.hiddenRepos);
  const groups = useMemo(() => machineSpaces(worktrees.filter((w) => !hidden.includes(w.repo_id)), machines, { agents: Object.values(agents) }), [worktrees, machines, agents, hidden]);
  const many = machines.length > 0;
  return (
    <HomeSection id="spaces" label="spaces">
      {groups.map((g) => (
        <div key={g.machine?.name ?? ""} className="home-machine-group">
          {many && <MachineLabel machine={g.machine} open={g.open.length} />}
          {g.open.map((w) => <SpaceLine key={w.id} w={w} />)}
          {g.open.length === 0 && <p className="home-quiet">{g.machine && g.machine.state !== "connected" ? `${g.machine.name} is ${STATE_TEXT[g.machine.state]}.` : "No open spaces."}</p>}
        </div>
      ))}
    </HomeSection>
  );
}

const scanCount = (): Promise<number | null> =>
  rpcParsed("session_scan", z.array(scannedSessionSchema), { limit: SCAN_LIMIT, since_ms: null })
    .then((list) => list.length)
    .catch(() => null);

function useImportable(): number | null {
  const [count, setCount] = useState<number | null>(null);
  useEffect(() => {
    let current = true;
    void scanCount().then((n) => current && setCount(n));
    return () => {
      current = false;
    };
  }, []);
  return count;
}

function ReopenChip({ w }: { w: Worktree }) {
  const where = useStore((s) => [w.kind === "loose" ? "space" : repoName(s, w.repo_id), machineOf(w.id)].filter(Boolean).join(" · "));
  return (
    <button type="button" className="reopen-chip" data-nav title={w.path} onClick={() => void openWorktree(w.id)}>
      <SpaceAvatar w={w} />
      <span className="reopen-chip-name">{w.name}</span>
      <span className="reopen-chip-where">{where}</span>
      <span className="reopen-chip-age">{w.last_active_ms ? ago(w.last_active_ms) : ""}</span>
    </button>
  );
}

function ReopenSection() {
  const worktrees = useStore((s) => s.worktrees);
  const closed = useMemo(() => closedSpaces(worktrees), [worktrees]);
  const importable = useImportable();
  const aside = (
    <>
      {closed.length > REOPEN_SHOWN && (
        <button type="button" className="home-sec-link" onClick={() => setState({ dialog: { kind: "new-space", mode: "reopen" } })}>
          <RotateCcw className="icon" />
          all {closed.length} closed
        </button>
      )}
      <button type="button" className="home-sec-link" onClick={() => setState({ dialog: { kind: "new-space", mode: "import" } })}>
        <Download className="icon" />
        import a session{importable ? <span className="home-sec-count">{importable}</span> : null}
      </button>
    </>
  );
  return (
    <HomeSection id="reopen" label="reopen" aside={aside}>
      {closed.length === 0 ? <p className="home-quiet">No closed spaces.</p> : <div className="reopen-grid">{closed.slice(0, REOPEN_SHOWN).map((w) => <ReopenChip key={w.id} w={w} />)}</div>}
    </HomeSection>
  );
}

/** Home with no search: what happened, the open spaces of each machine, the closed ones, then the sections of addons. */
export function HomeOverview() {
  return (
    <>
      <SinceSection />
      <SpacesSection />
      <ReopenSection />
      {homeSections().map((section) => (
        <div key={section.id} id={homeSectionId(section.id)} className="home-sec">
          <Suspense fallback={null}>
            <section.component />
          </Suspense>
        </div>
      ))}
    </>
  );
}
