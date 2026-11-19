import { Dialogs } from "../Dialogs";
import { Button, IconButton } from "../components/ui";
import { Plus } from "lucide-react";
import type { Dialog } from "../store";
import { DndContext } from "@dnd-kit/core";
import { SortableContext } from "@dnd-kit/sortable";
import { useEffect, useState, type ReactNode } from "react";
import { getState, setState, setUi, toast, useStore } from "../store";
import { applyFrame } from "../daemonSync";
import { defaultUi } from "../uiState";
import { Home, WorktreeCard } from "../Home";
import { Settings } from "../Settings";
import { addonViews } from "../addons";
import { Palette } from "../Palette";
import { ToastDock } from "../shell/ToastDock";
import { RightSidebar } from "../RightSidebar";
import { Sidebar, WorktreeRow } from "../Sidebar";
import { WorktreePreview } from "../WorktreePreview";
import { BOARD_REPO, rowBoard } from "./rowBoard";
import { LeftRail } from "../shell/LeftRail";
import { BottomStrip } from "../shell/BottomStrip";
import { aPane } from "../test-fixtures";
import { WorktreeHeader } from "../WorktreeHeader";
import { CenterHead } from "../shell/TopStrip";
import { TabBar } from "../Tabs";
import { LayoutStack } from "../Layout";
import { LayoutDnd } from "../LayoutDnd";
import { getTerminal } from "../terminals";
import { applyTheme, resolveTheme } from "../theme";
import type { Config, Pane, Tab, ThemeFile } from "../types";
import type { ReviewList, ReviewPr } from "../generated";
import type { ActivityEvent, AgentPresence, AgentState, Frame, GitSummary, HomeOptions, Repo, Subagent, Worktree } from "../types";

const REPO: Repo = { id: "r1", path: "/Users/you/Projects/tomo", name: "tomo", exists: true, remote_url: "git@github.com:you/tomo.git" };

const git = (patch: Partial<GitSummary> = {}): GitSummary => ({
  branch: "feat/thing",
  head: "abc1234",
  detached: false,
  dirty: false,
  files_changed: 0,
  untracked: 0,
  conflicts: 0,
  insertions: 0,
  deletions: 0,
  ahead: null,
  behind: null,
  upstream: "origin/feat/thing",
  ...patch,
});

const wt = (id: string, patch: Partial<Worktree> = {}): Worktree => ({
  id,
  repo_id: REPO.id,
  kind: "worktree",
  path: `/Users/you/tomo/worktrees/tomo/${id}`,
  name: id,
  branch: "feat/thing",
  head: "abc1234",
  detached: false,
  is_main: false,
  exists: true,
  git: git(),
  metadata: { display_name: null, tags: [] },
  last_active_ms: Date.now(),
  first_seen_ms: Date.now(),
  archived_at_ms: null,
  archiving: false,
  tab_count: 1,
  pane_count: 1,
  ...patch,
});

const agent = (worktreeId: string, kind: AgentPresence["kind"], state: AgentState, n = 0): AgentPresence => ({
  pane_id: `${worktreeId}-p${n}`,
  worktree_id: worktreeId,
  kind,
  state,
  session_ref: null,
  authority: "lifecycle",
  updated_at_ms: Date.now(),
  pid: null,
  estimated: false,
  seen: false,
});

const sub = (id: string | null, label: string, state: AgentState, description: string | null, minutesAgo = 1): Subagent => ({ id, label, description, state, started_at_ms: Date.now() - minutesAgo * 60_000 , updated_at_ms: Date.now() - minutesAgo * 60_000 });

/** One named state of one component. The gallery renders each on its own, with nothing else on screen. */
interface Scene {
  name: string;
  worktree: Worktree;
  agents?: AgentPresence[];
  /** An addon event such as `pr_changed`, so an addon state can be shown without naming the addon here. */
  frame?: Frame;
}

const SCENES: Scene[] = [
  { name: "quiet", worktree: wt("quiet") },
  { name: "dirty tree", worktree: wt("dirty", { git: git({ dirty: true, files_changed: 3, insertions: 42, deletions: 7 }) }) },
  { name: "detached head", worktree: wt("detached", { branch: null, detached: true }) },
  { name: "one agent working", worktree: wt("working"), agents: [agent("working", "claude", "working")] },
  { name: "one agent idle", worktree: wt("resting"), agents: [agent("resting", "claude", "idle")] },
  { name: "turn done", worktree: wt("finished"), agents: [{ ...agent("finished", "claude", "done"), updated_at_ms: Date.now() - 3 * 60_000 }] },
  { name: "needs you", worktree: wt("asking"), agents: [agent("asking", "claude", "waiting")] },
  { name: "agent dead", worktree: wt("crashed"), agents: [agent("crashed", "claude", "dead")] },
  { name: "dead, seen, and one working", worktree: wt("mixed"), agents: [{ ...agent("mixed", "claude", "dead"), seen: true }, agent("mixed", "codex", "working", 1)] },
  { name: "no signal", worktree: wt("silent"), agents: [agent("silent", "pi", "unknown")] },
  { name: "estimated from CPU", worktree: wt("guess"), agents: [{ ...agent("guess", "codex", "working"), estimated: true }] },
  { name: "done, subagent runs", worktree: wt("background"), agents: [{ ...agent("background", "claude", "done"), subagents: [sub("b1", "Explore", "working", "watch the build", 2), sub("b2", "Plan", "exited", "plan the fix", 4)] }] },
  {
    name: "action crashed",
    worktree: wt("storybook"),
    agents: [agent("storybook", "claude", "idle")],
    frame: { seq: 6, event: "actions_changed", data: { set: { worktree_id: "storybook", actions: [{ id: "storybook", label: "storybook", command: "pnpm sample", mode: "pane", show: "topbar", shortcut: null }, { id: "serve", label: "serve", command: "pnpm dev", mode: "pane", show: "topbar", shortcut: null }], error: null, from_repo: false } } },
  },
  {
    name: "subagents",
    worktree: wt("fanout"),
    agents: [{ ...agent("fanout", "claude", "working"), subagents: [sub("s1", "Explore", "working", "find the hook table", 3), sub("s2", "Plan", "exited", "plan the status change", 5), sub(null, "general-purpose", "working", "check the reduced-motion guard", 0)] }],
  },
  {
    name: "many subagents",
    worktree: wt("swarm"),
    agents: [{ ...agent("swarm", "claude", "waiting"), subagents: ["a", "b", "c", "d", "e"].map((id, i) => sub(id, "Explore", i === 0 ? "waiting" : "working", `read part ${id} of the docs`, i)) }],
  },
  { name: "asleep after idle", worktree: wt("eepy"), agents: [{ ...agent("eepy", "claude", "idle"), sleep: "asleep", updated_at_ms: Date.now() - 2 * 3600_000 }] },
  { name: "asleep after done", worktree: wt("eepy-done"), agents: [{ ...agent("eepy-done", "claude", "done"), sleep: "asleep" }, { ...agent("eepy-done", "codex", "idle", 1), sleep: "asleep" }] },
  { name: "one awake, one asleep", worktree: wt("half-eepy"), agents: [{ ...agent("half-eepy", "claude", "done"), sleep: "asleep" }, agent("half-eepy", "codex", "idle", 1)] },
  { name: "three agents", worktree: wt("crowd"), agents: [agent("crowd", "claude", "working"), agent("crowd", "codex", "idle", 1), agent("crowd", "pi", "waiting", 2)] },
  { name: "tags", worktree: wt("tagged", { metadata: { display_name: null, tags: ["checkout", "spike", "review"] } }) },
  { name: "archived", worktree: wt("archived", { archived_at_ms: Date.now() }) },
  { name: "archiving", worktree: wt("busy", { archiving: true }) },
  { name: "directory missing", worktree: wt("gone", { exists: false }) },
  { name: "main worktree", worktree: wt("tomo", { is_main: true }) },
  { name: "pull request open", worktree: wt("pr-open"), frame: { seq: 1, event: "pr_changed", data: { worktree_id: "pr-open", pr: { number: 12, title: "Add the thing", url: "", state: "open", draft: false, review_decision: null, mergeable: "mergeable", checks_passed: 3, checks_failed: 0, checks_pending: 0, fetched_at_ms: 1 } } } },
  { name: "checks failed", worktree: wt("pr-fail"), frame: { seq: 2, event: "pr_changed", data: { worktree_id: "pr-fail", pr: { number: 13, title: "Break the thing", url: "", state: "open", draft: false, review_decision: null, mergeable: "mergeable", checks_passed: 1, checks_failed: 2, checks_pending: 0, fetched_at_ms: 1 } } } },
  { name: "checks running", worktree: wt("pr-run"), frame: { seq: 3, event: "pr_changed", data: { worktree_id: "pr-run", pr: { number: 14, title: "Try the thing", url: "", state: "open", draft: true, review_decision: null, mergeable: null, checks_passed: 0, checks_failed: 0, checks_pending: 4, fetched_at_ms: 1 } } } },
  { name: "linear in review", worktree: wt("linear-review", { branch: "simon/eng-12-add-a-dark-mode-toggle" }), frame: { seq: 5, event: "linear_changed", data: { status: { available: true, reason: null, fetched_at_ms: 1, links: [
    { worktree_id: "linear-review", issue: { identifier: "ENG-12", title: "Add a dark mode toggle", url: "", state: { name: "In Review", kind: "started", color: "#0f783c" }, assignee: "Alex", priority: "Medium" } },
    { worktree_id: "linear-todo", issue: { identifier: "ENG-34", title: "Fix the flaky upload test", url: "", state: { name: "Todo", kind: "unstarted", color: "#e2e2e2" }, assignee: null, priority: "No priority" } },
  ] } } } },
  { name: "linear todo (pale colour)", worktree: wt("linear-todo", { branch: "simon/eng-34-fix-the-flaky-upload-test" }) },
  { name: "merged", worktree: wt("pr-merged"), frame: { seq: 4, event: "pr_changed", data: { worktree_id: "pr-merged", pr: { number: 15, title: "Shipped the thing", url: "", state: "merged", draft: false, review_decision: "approved", mergeable: null, checks_passed: 5, checks_failed: 0, checks_pending: 0, fetched_at_ms: 1 } } } },
];

/**
 * Seeds the store from the scenes once. Every view reads one module-level store, so a
 * fixture is all a part needs to render on its own, with no daemon and no window chrome.
 */
const CRASH = { id: "crash-storybook", worktree_id: "storybook", pane_id: "storybook-action", level: "attention", message: "storybook exited with code 1", created_at_ms: Date.now(), viewed_at_ms: null, kind: "crash", url: null, agent_kind: null, resolved_at_ms: null } as const;

const MIN = 60_000;
const CLOSED_SPACES = [
  wt("old-spike", { name: "old-spike", branch: "you/old-spike", tab_count: 0, last_active_ms: Date.now() - 3 * 60 * MIN }),
  wt("docs-pass", { name: "docs-pass", branch: "you/docs-pass", tab_count: 0, last_active_ms: Date.now() - 26 * 60 * MIN }),
  wt("scratch-notes", { repo_id: "", kind: "loose", name: "notes", path: "/Users/you/notes", git: null, branch: null, tab_count: 0, last_active_ms: Date.now() - 50 * MIN }),
];

/** The events that the "since you left" summary reads: news after the mark, one event before it, and one that is not news. */
const event = (id: string, kind: string, minutesAgo: number, patch: Partial<ActivityEvent>): ActivityEvent => ({ id, kind, occurred_at_ms: Date.now() - minutesAgo * MIN, worktree_id: null, pane_id: null, agent_kind: null, title: kind, detail: null, payload: {}, attention_id: null, ...patch });
const ACTIVITY: ActivityEvent[] = [
  event("e-merged", "pr_merged", 38, { worktree_id: "pr-merged", title: "PR #15 merged", detail: "Shipped the thing", payload: { number: 15, url: "https://github.com/you/tomo/pull/15" } }),
  event("e-crash", "action_crashed", 22, { worktree_id: "storybook", pane_id: "storybook-action", title: "storybook crashed", detail: "exit code 1", attention_id: "crash-storybook" }),
  event("e-hook", "hook_failed", 64, { worktree_id: "tagged", title: "hook post-create failed", detail: "pnpm install exited 1" }),
  event("e-start", "agent_started", 12, { worktree_id: "working", agent_kind: "claude", title: "claude started" }),
  event("e-old", "pr_merged", 300, { worktree_id: "pr-open", title: "PR #9 merged", payload: { number: 9, url: "https://github.com/you/tomo/pull/9" } }),
];

/** Pull requests of every group and state, for the section on Home. */
const pr = (number: number, title: string, patch: Partial<ReviewPr>): ReviewPr => ({
  repo_id: "r1", number, title, url: `https://github.com/you/tomo/pull/${number}`, author: "ana", draft: false, why: "other", cross_repo: false, branch: `pr-${number}`, head_oid: "abc",
  review_decision: null, checks: "success", additions: 40, deletions: 8, activity_ms: Date.now() - 30 * MIN, tickets: [], approvals: 0, comments: 0, conflicts: false, created_ms: Date.now() - 2 * 24 * 60 * MIN, merged_ms: null, ...patch,
});
const REVIEWS: ReviewList = {
  available: true,
  reason: null,
  fetched_at_ms: Date.now() - 2 * MIN,
  prs: [
    pr(431, "Sessions: resume a Codex thread from its rollout file", { why: "requested", author: "mei", activity_ms: Date.now() - 18 * MIN, comments: 3, checks: "pending", additions: 212, deletions: 31 }),
    pr(428, "Daemon: keep the review cache across a restart", { why: "new_commits", author: "jonas", activity_ms: Date.now() - 70 * MIN, approvals: 1, comments: 6, conflicts: true }),
    pr(425, "Docs: the herdr grid in DESIGN.md", { why: "team_requested", author: "ana", draft: true, activity_ms: Date.now() - 5 * 60 * MIN, checks: null, additions: 18, deletions: 2 }),
    pr(433, "Home: since you left and the spaces of each machine", { why: "mine", author: "you", review_decision: "approved", approvals: 2, comments: 4, activity_ms: Date.now() - 9 * MIN, created_ms: Date.now() - 40 * MIN, additions: 640, deletions: 410 }),
    pr(429, "Machines: forward a port of a remote dev server", { why: "mine", author: "you", review_decision: "changes_requested", checks: "failure", comments: 9, activity_ms: Date.now() - 3 * 60 * MIN }),
    pr(420, "Tabs: a closed active tab gives its place to the last tab", { why: "merged", author: "you", merged_ms: Date.now() - 50 * MIN, activity_ms: Date.now() - 50 * MIN }),
    pr(417, "Sidebar: pin a worktree", { why: "merged", author: "you", merged_ms: Date.now() - 26 * 60 * MIN }),
    pr(399, "Bump the xterm addons", { why: "other", author: "renovate", activity_ms: Date.now() - 4 * 24 * 60 * MIN }),
    pr(402, "Editor: soft wrap in Markdown", { why: "approved", author: "kai", review_decision: "approved", approvals: 2 }),
  ],
};

const STUDIO_REPO: Repo = { id: "studio/r1", path: "/Users/you/code/api", name: "api", exists: true, remote_url: null };
const REMOTE_SPACES = [
  wt("studio/api-auth", { repo_id: STUDIO_REPO.id, name: "auth-rework", branch: "you/auth-rework", tab_count: 2 }),
  wt("studio/scratch", { repo_id: "", kind: "loose", name: "scratch", path: "/Users/you/scratch", git: null, branch: null }),
  wt("attic/notes", { repo_id: "", kind: "loose", name: "notes", path: "/home/you/notes", git: null, branch: null }),
];
const MACHINES = [
  { name: "studio", target: "you@studio", state: "connected", problem: null, host_name: "Studio", version: "0.1.0" },
  { name: "attic", target: "you@attic", state: "unreachable", problem: "ssh: connect to host attic port 22: Operation timed out", host_name: null, version: null },
  { name: "nas", target: "you@nas", state: "connected", problem: null, host_name: "nas", version: "0.1.0" },
] as const;

/** The tabs and panes of the workspace scene: one pane in each tab, as in the app. */
const WORKSPACE_ID = "crowd";
const WORKSPACE_CWD = "/Users/you/tomo/worktrees/tomo/crowd";
const WORKSPACE_PANES: Pane[] = [
  aPane({ id: "crowd-p0", tab_id: "ws-1", worktree_id: WORKSPACE_ID, title: "claude", cwd: WORKSPACE_CWD }),
  aPane({ id: "ws-shell", tab_id: "ws-1", worktree_id: WORKSPACE_ID, title: "zsh", cwd: WORKSPACE_CWD }),
  aPane({ id: "crowd-p1", tab_id: "ws-2", worktree_id: WORKSPACE_ID, title: "codex", cwd: WORKSPACE_CWD }),
  aPane({ id: "crowd-p2", tab_id: "ws-3", worktree_id: WORKSPACE_ID, title: "pi", cwd: WORKSPACE_CWD }),
  aPane({ id: "ws-dev", tab_id: "ws-4", worktree_id: WORKSPACE_ID, title: "pnpm dev", process_cmd: "pnpm", cwd: `${WORKSPACE_CWD}/app` }),
];
const leaf = (pane_id: string) => ({ type: "leaf", pane_id }) as const;
const WORKSPACE_TABS: Tab[] = [
  { id: "ws-1", worktree_id: WORKSPACE_ID, title: "claude", position: 0, layout: leaf("crowd-p0"), active_pane_id: "crowd-p0", is_active: true, pinned: false },
  { id: "ws-2", worktree_id: WORKSPACE_ID, title: "codex", position: 1, layout: leaf("crowd-p1"), active_pane_id: "crowd-p1", is_active: false, pinned: false },
  { id: "ws-3", worktree_id: WORKSPACE_ID, title: "pi", position: 2, layout: leaf("crowd-p2"), active_pane_id: "crowd-p2", is_active: false, pinned: false },
  { id: "ws-4", worktree_id: WORKSPACE_ID, title: "pnpm dev", position: 3, layout: leaf("ws-dev"), active_pane_id: "ws-dev", is_active: false, pinned: false },
  { id: "ws-5", worktree_id: WORKSPACE_ID, title: "zsh", position: 4, layout: leaf("ws-shell"), active_pane_id: "ws-shell", is_active: false, pinned: false },
];
const WORKSPACE_TEXT: Record<string, string> = {
  "crowd-p0": "\x1b[90m> \x1b[0mfind the hook table and check the reduced-motion guard\r\n\r\n\x1b[35m*\x1b[0m Read app/src/styles/tokens.css\r\n\x1b[35m*\x1b[0m Read app/src/theme.ts\r\n\x1b[33m*\x1b[0m Thinking...\r\n",
  "ws-shell": "\x1b[32m~/tomo/crowd\x1b[0m \x1b[34mfeat/thing\x1b[0m $ git status --short\r\n \x1b[31mM\x1b[0m app/src/styles/tokens.css\r\n \x1b[31mM\x1b[0m app/src/theme.ts\r\n\x1b[32m~/tomo/crowd\x1b[0m \x1b[34mfeat/thing\x1b[0m $ ",
};

const GALLERY_AGENTS = { claude: { command: "claude", args: [] }, codex: { command: "codex", args: [] }, pi: { command: "pi", args: [] } };
const GALLERY_CONFIG = { shell: "/bin/zsh", font_family: "Menlo, monospace", font_size: 12, scrollback_lines: 1000, editor_command: [], branch_prefix: "you/", keybindings: {}, agents: GALLERY_AGENTS, hooks: [], notifications: { desktop: true, sounds: false }, sleep_after_minutes: 30, predictive_echo: "auto", theme: { name: "slab-dark", light: "slab-light", dark: "slab-dark", colors: {} } } as unknown as Config;

declare global {
  interface Window {
    gallery?: { theme: (file: ThemeFile) => void };
  }
}

/** Applies a theme file the way the app does, so a screenshot shows the theme on every surface and in the terminals. */
function useGalleryTheme(): void {
  useEffect(() => {
    window.gallery = {
      theme: (file) => {
        const config = { ...(getState().config ?? GALLERY_CONFIG), theme: { name: file.name, light: "slab-light", dark: "slab-dark", colors: {} } } as Config;
        const themes = [...getState().themes.filter((t) => t.name !== file.name), file];
        setState({ config, themes });
        applyTheme(document.documentElement, resolveTheme(config.theme, file.scheme === "dark", themes));
      },
    };
    return () => {
      delete window.gallery;
    };
  }, []);
}

const CENTER_VIEWS: Record<string, () => ReactNode> = {
  home: () => <Home />,
  settings: () => <Settings />,
};

/** The centre of a global view, the way the app picks it: a core view, an addon view, or Home. */
function ViewCenter({ view }: { view: string }) {
  const addon = addonViews().find((v) => v.id === view);
  if (addon) return <addon.component />;
  return <>{(CENTER_VIEWS[view] ?? CENTER_VIEWS.home)()}</>;
}

/** The whole window: sidebar, head, the tab bar and the pane of the active tab or a global view, and the bottom strip. */
function Workspace() {
  const worktree = getState().worktrees.find((w) => w.id === WORKSPACE_ID)!;
  const view = useStore((s) => s.ui.view);
  const active = useStore((s) => s.tabs[WORKSPACE_ID]?.find((t) => t.is_active)) ?? WORKSPACE_TABS[0];
  useEffect(() => {
    const timer = window.setTimeout(() => Object.entries(WORKSPACE_TEXT).forEach(([id, text]) => getTerminal(id)?.term?.write(text)), 600);
    return () => window.clearTimeout(timer);
  }, []);
  return (
    <div className="app gallery-workspace" data-left="open" data-right="closed">
      <div className="shell-keep">
        <Sidebar />
      </div>
      <main className="center">
        <CenterHead worktree={view === "worktree" ? worktree : null} layout={{ left: "open", right: "closed", leftCol: 268, rightCol: 0 }} />
        {view === "worktree" ? (
          <LayoutDnd>
            <TabBar worktreeId={WORKSPACE_ID} />
            <LayoutStack active={active} />
          </LayoutDnd>
        ) : (
          <ViewCenter view={view} />
        )}
      </main>
      <BottomStrip left="open" />
      <Palette />
      <ToastDock />
    </div>
  );
}

function seed(): void {
  const board = rowBoard(Date.now());
  const worktrees = SCENES.map((s) => s.worktree);
  const agents = [...SCENES.flatMap((s) => s.agents ?? []), ...board.agents, agent("studio/api-auth", "codex", "waiting")];
  const panes = [aPane({ id: CRASH.pane_id, worktree_id: "storybook", live: false, exit_code: 1, source: { kind: "action", id: "storybook", label: "storybook" } }), ...board.panes];
  setState({
    ...getState(),
    loaded: true,
    connected: true,
    repos: [REPO, BOARD_REPO, STUDIO_REPO],
    worktrees: [...worktrees, ...board.worktrees, ...REMOTE_SPACES, ...CLOSED_SPACES],
    activity: ACTIVITY,
    reviews: REVIEWS,
    machines: MACHINES.map((m) => ({ ...m })),
    agents: Object.fromEntries(agents.map((a) => [a.pane_id, a])),
    attention: [CRASH, ...board.attention],
    config: getState().config ?? GALLERY_CONFIG,
    tabs: { [WORKSPACE_ID]: WORKSPACE_TABS },
    panes: Object.fromEntries([...panes, ...WORKSPACE_PANES.map((p) => ({ ...p, agent: agents.find((a) => a.pane_id === p.id) ?? null }))].map((p) => [p.id, p])),
    rowErrors: board.rowErrors,
    resources: Object.fromEntries(Object.entries(board.rssBytes).map(([id, rss]) => [id, { worktree_id: id, rss_bytes: rss, cpu_percent: 0, process_count: 1 }])),
    ui: { ...defaultUi, view: "worktree", activeWorktreeId: WORKSPACE_ID, hiddenRepos: [BOARD_REPO.id], homeSeenMs: Date.now() - 2 * 60 * MIN },
  });
  SCENES.forEach((s) => s.frame && applyFrame(s.frame));
  board.frames.forEach(applyFrame);
  const linear = getState().linear;
  if (linear) setState({ linear: { ...linear, links: [...linear.links, ...board.linear] } });
}

/** The rows of the approved Sidebar board, one column in each theme's own panel, and the hover cards beside their rows. */
function RowBoard() {
  const [board] = useState(() => rowBoard(Date.now()));
  const byId = (id: string) => getState().worktrees.find((w) => w.id === id)!;
  const row = (id: string) => <WorktreeRow key={id} w={byId(id)} active={id === board.active} />;
  return (
    <DndContext>
      <SortableContext items={[]}>
        <h2 className="gallery-head">worktree rows</h2>
        <div className="gallery-rows" data-board="rows">{board.worktrees.map((w) => row(w.id))}</div>
        <h2 className="gallery-head">the open space shows every subagent</h2>
        <div className="gallery-rows" data-board="open">
          <WorktreeRow w={byId("board-isahaya")} active />
        </div>
        <h2 className="gallery-head">worktree hover cards</h2>
        <div className="gallery-pairs" data-board="hovers">
          {board.hovers.map((id) => (
            <div key={id} className="gallery-pair">
              <div className="gallery-rows">{row(id)}</div>
              <div className="popover preview-card">
                <WorktreePreview w={byId(id)} />
              </div>
            </div>
          ))}
        </div>
      </SortableContext>
    </DndContext>
  );
}

const nowMs = Date.now();

const SAMPLE_TOASTS = [
  { level: "info", title: "Copied the branch name", sticky: true },
  { level: "warning", title: "studio is slow to answer", detail: "The last reply took 4 s.", sticky: true },
  { level: "error", title: "Could not start pi", detail: "spawn pi ENOENT", sticky: true },
] as const;

/** Store changes that the daemon would send, so the motion of the sidebar can be seen and filmed. */
const MOTION: { label: string; run: () => void }[] = [
  { label: "archive crowd", run: () => setState({ worktrees: getState().worktrees.map((w) => (w.id === "crowd" ? { ...w, archived_at_ms: nowMs } : w)) }) },
  { label: "add worktree", run: () => setState({ worktrees: [...getState().worktrees, wt("added")] }) },
  { label: "touch quiet", run: () => setState({ worktrees: getState().worktrees.map((w) => (w.id === "quiet" ? { ...w, last_active_ms: Date.now() + 60_000 } : w)) }) },
  {
    label: "add subagent",
    run: () => {
      const a = getState().agents["fanout-p0"];
      setState({ agents: { ...getState().agents, [a.pane_id]: { ...a, subagents: [...(a.subagents ?? []), sub(`n${a.subagents?.length ?? 0}`, "Explore", "working", "a new task", 0)] } } });
    },
  },
  {
    label: "end turn",
    run: () => {
      const a = getState().agents["fanout-p0"];
      setState({ agents: { ...getState().agents, [a.pane_id]: { ...a, state: "idle", subagents: [] } } });
    },
  },
  {
    label: "finish turn",
    run: () => {
      const a = getState().agents["working-p0"];
      setState({ agents: { ...getState().agents, [a.pane_id]: { ...a, state: a.state === "working" ? "done" : "working", updated_at_ms: Date.now() } } });
    },
  },
  { label: "reset", run: seed },
];

/** Every dialog the app opens, so each one can be read in each theme. */
const DIALOGS: { label: string; dialog: Dialog }[] = [
  { label: "import", dialog: { kind: "new-space", mode: "import" } },
  { label: "add repo", dialog: { kind: "add-repo" } },
  { label: "create worktree", dialog: { kind: "create-worktree" } },
  { label: "confirm", dialog: { kind: "confirm", title: "Close the tab?", body: "The shell in this tab stops.", confirmLabel: "Close", onConfirm: () => {} } },
  { label: "confirm danger", dialog: { kind: "confirm", title: "Archive crowd?", body: "Tomo removes the worktree folder. The branch stays.", confirmLabel: "Archive", destructive: true, check: "Delete the branch too", onConfirm: () => {} } },
  { label: "prompt", dialog: { kind: "prompt", title: "Rename the tab", initial: "claude", placeholder: "tab name", onSubmit: () => {} } },
  { label: "integrations", dialog: { kind: "integrations" } },
  { label: "config check", dialog: { kind: "config-check" } },
  { label: "hook log", dialog: { kind: "hook-log" } },
  { label: "diagnostics", dialog: { kind: "diagnostics" } },
];

const BUTTON_VARIANTS = ["default", "subtle", "ghost", "danger", "link"] as const;

/** Every button variant and size, live and disabled, so a contrast check sees each state. */
function ButtonBoard() {
  return (
    <div className="gallery-buttons" data-board="buttons">
      {[false, true].map((disabled) => (
        <div key={String(disabled)} className="gallery-picker">
          {BUTTON_VARIANTS.flatMap((variant) =>
            (["md", "sm"] as const).map((size) => (
              <Button key={`${variant}-${size}`} variant={variant} size={size} disabled={disabled}>
                {variant} {size}
              </Button>
            )),
          )}
          <IconButton label="Add" disabled={disabled}>
            <Plus className="icon" />
          </IconButton>
          <input placeholder="placeholder" disabled={disabled} />
          <label className="check">
            <input type="checkbox" disabled={disabled} defaultChecked /> check
          </label>
        </div>
      ))}
    </div>
  );
}

/** The Home layouts. The list shows only for a search or a filter, so the list view filters out archived work. */
const HOME_VIEWS: { label: string; home: Partial<HomeOptions> }[] = [
  { label: "cards", home: { scope: { kind: "repo", repoId: REPO.id }, filters: [] } },
  { label: "list", home: { scope: { kind: "all" }, filters: [{ kind: "archived", value: "no" }], view: "list", group: "none" } },
];

export function Gallery() {
  const [ready, setReady] = useState(false);
  const [inspector, setInspector] = useState(SCENES[1].worktree.id);
  useGalleryTheme();
  useEffect(() => {
    seed();
    setReady(true);
  }, []);
  if (!ready) return null;
  const shown = SCENES.find((s) => s.worktree.id === inspector) ?? SCENES[0];
  return (
    <div className="gallery">
      <RowBoard />
      <h2 className="gallery-head">worktree card</h2>
      <div className="gallery-grid">
        {SCENES.map((s) => (
          <figure key={s.name} className="gallery-cell">
            <figcaption className="gallery-caption">{s.name}</figcaption>
            <WorktreeCard w={s.worktree} />
          </figure>
        ))}
      </div>
      <h2 className="gallery-head">worktree header</h2>
      <div className="app gallery-header">
        <WorktreeHeader worktree={SCENES.find((sc) => sc.worktree.id === "storybook")!.worktree} />
      </div>
      <h2 className="gallery-head">workspace</h2>
      <div className="gallery-picker">
        {["worktree", "home", "settings"].map((view) => (
          <button key={view} type="button" className="seg" data-view={view} onClick={() => setUi({ view })}>
            {view}
          </button>
        ))}
        <button type="button" className="seg" data-open="palette" onClick={() => setState({ paletteOpen: true })}>
          palette
        </button>
        <button type="button" className="seg" data-open="toasts" onClick={() => SAMPLE_TOASTS.forEach(toast)}>
          toasts
        </button>
      </div>
      <Workspace />
      <h2 className="gallery-head">sidebar</h2>
      <div className="gallery-picker">
        {MOTION.map((m) => (
          <button key={m.label} type="button" className="seg" onClick={m.run}>
            {m.label}
          </button>
        ))}
      </div>
      <div className="gallery-shells">
        <div className="app gallery-shell" data-shell="open">
          <Sidebar />
          <BottomStrip left="open" />
        </div>
        <div className="app gallery-shell" data-shell="minimal">
          <LeftRail />
          <BottomStrip left="minimal" />
        </div>
      </div>
      <h2 className="gallery-head">home</h2>
      <div className="gallery-picker">
        {HOME_VIEWS.map((v) => (
          <button key={v.label} type="button" className="seg" onClick={() => setUi({ home: { ...getState().ui.home, ...v.home } })}>
            {v.label}
          </button>
        ))}
        {MOTION.map((m) => (
          <button key={m.label} type="button" className="seg" onClick={m.run}>
            {m.label}
          </button>
        ))}
      </div>
      <div className="app gallery-home">
        <Home />
      </div>
      <h2 className="gallery-head">new space</h2>
      <div className="gallery-picker">
        {(["loose", "worktree", "reopen"] as const).map((mode) => (
          <button key={mode} type="button" className="seg" data-new-space={mode} onClick={() => setState({ dialog: { kind: "new-space", mode } })}>
            {mode}
          </button>
        ))}
        <button type="button" className="seg" data-new-space="studio" onClick={() => setState({ dialog: { kind: "new-space", mode: "loose", machine: "studio" } })}>
          loose on studio
        </button>
      </div>
      <div className="gallery-picker">
        {DIALOGS.map((d) => (
          <button key={d.label} type="button" className="seg" data-dialog={d.label} onClick={() => setState({ dialog: d.dialog })}>
            {d.label}
          </button>
        ))}
      </div>
      <Dialogs />
      <h2 className="gallery-head">buttons</h2>
      <ButtonBoard />
      <h2 className="gallery-head">right inspector</h2>
      <div className="gallery-picker">
        {SCENES.map((s) => (
          <button key={s.name} type="button" className={`seg${s.worktree.id === inspector ? " seg-active" : ""}`} onClick={() => setInspector(s.worktree.id)}>
            {s.name}
          </button>
        ))}
      </div>
      <div className="gallery-inspector">
        <RightSidebar worktree={shown.worktree} />
      </div>
    </div>
  );
}
