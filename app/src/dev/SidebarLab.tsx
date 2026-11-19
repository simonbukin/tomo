import { useEffect, useState } from "react";
import { getState, setState } from "../store";
import { defaultUi } from "../uiState";
import { Sidebar } from "../Sidebar";
import { LeftRail } from "../shell/LeftRail";
import { BottomStrip } from "../shell/BottomStrip";
import { applyTheme, resolveTheme } from "../theme";
import type { AgentPresence, AgentState, AttentionItem, Config, GitSummary, Repo, ThemeFile, Worktree } from "../types";

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const NOW = Date.now();

const HOLLY: Repo = { id: "holly", path: "/Users/you/Projects/holly", name: "holly", exists: true, remote_url: null };
const TOMO: Repo = { id: "tomo", path: "/Users/you/Projects/tomo", name: "tomo", exists: true, remote_url: null };
const API: Repo = { id: "studio/api", path: "/Users/you/code/api", name: "api", exists: true, remote_url: null };

const git = (branch: string, patch: Partial<GitSummary> = {}): GitSummary => ({ branch, head: "abc1234", detached: false, dirty: false, files_changed: 0, untracked: 0, conflicts: 0, insertions: 0, deletions: 0, ahead: 0, behind: 0, upstream: `origin/${branch}`, ...patch });

const space = (id: string, repo: Repo | null, name: string, branch: string | null, patch: Partial<Worktree> = {}): Worktree => ({
  id,
  repo_id: repo?.id ?? "",
  kind: repo ? "worktree" : "loose",
  path: `/Users/you/${repo?.name ?? "spaces"}/${name}`,
  name,
  branch,
  head: "abc1234",
  detached: false,
  is_main: false,
  exists: true,
  git: branch ? git(branch) : null,
  metadata: { display_name: null, tags: [] },
  last_active_ms: NOW - (id.length % 9) * 37 * MIN,
  first_seen_ms: NOW - (id.length % 7) * DAY,
  archived_at_ms: null,
  archiving: false,
  tab_count: 1,
  pane_count: 1,
  ...patch,
});

const CITIES = [
  "Kirishima", "Tochigi", "Nanae", "Higashiura", "Mitaka", "Chuo", "Kagoshima", "Nasushiobara", "Iizuka", "Higashimurayama",
  "Hikone", "Obihiro", "Tokushima", "Yonago", "Midori", "Ichikawa", "Kanuma", "Awaji", "Ebina", "Ishinomaki",
  "Kashiwa", "Nagano", "Sakai", "Otaru", "Beppu", "Fukaya", "Gifu", "Hakodate", "Ibaraki", "Joetsu",
  "Kure", "Matsue", "Nara", "Omura", "Rumoi", "Sendai", "Toyama", "Uji", "Wakkanai", "Yamagata",
];
const BRANCHES = [
  "simon/lr-bug-manager", "simon/more-perf", "tommy/hol-3898-make-every-column-sortable-in-the-pdq-report", "simon/hol-4339-fix-sampler-zod-mismatch",
  "simon/hol-4782-limit-cost-segments-to-prevent-horizontal", "fix/hol-4433-rename-study-data-excel-button-to-census-data-in-labor", "simon/proto-compare",
  "simon/static-costing-artifact", "chore/unit-test-ci-speed-test", "simon/for-asha-test",
];

const HOLLY_SPACES = CITIES.map((name, i) => space(`h${i}`, HOLLY, name, BRANCHES[i % BRANCHES.length], { tab_count: i < 30 ? 1 : 0 }));
const STALE = [
  space("stale-yokosuka", HOLLY, "Yokosuka", "simon/satisfying-dark-mode", { tab_count: 0, last_active_ms: NOW - 9 * DAY }),
  space("stale-miyakonojo", HOLLY, "Miyakonojō", "simon/hol-4065-costing-ux-reduce-intermediate-table-clutter-show-answer", { tab_count: 0, last_active_ms: NOW - 12 * DAY }),
];
const TOMO_SPACES = [
  space("t-main", TOMO, "tomo", "main", { is_main: true }),
  space("t-flat", TOMO, "flat-sidebar", "simon/flat-sidebar", { git: git("simon/flat-sidebar", { dirty: true }) }),
  space("t-spaces", TOMO, "spaces", "simon/spaces"),
];
const LOOSE = [space("l-notes", null, "notes", null), space("l-scratch", null, "scratch", null)];
const REMOTE = [
  space("studio/a1", API, "auth-rework", "you/auth-rework", { tab_count: 2 }),
  space("studio/a2", API, "rate-limits", "you/rate-limits"),
  space("studio/l1", null, "logs", null),
];

const agent = (worktreeId: string, state: AgentState, patch: Partial<AgentPresence> = {}): AgentPresence => ({
  pane_id: `${worktreeId}-p`,
  worktree_id: worktreeId,
  kind: "claude",
  state,
  session_ref: null,
  authority: "lifecycle",
  updated_at_ms: NOW - 5 * MIN,
  pid: null,
  estimated: false,
  seen: false,
  ...patch,
});

const AGENTS: AgentPresence[] = [
  agent("h3", "waiting"),
  agent("h24", "idle", { seen: true }),
  agent("h17", "idle", { seen: true }),
  agent("h9", "dead", { updated_at_ms: NOW - 40 * MIN }),
  agent("h5", "working", { activity: "Read app/src/Sidebar.tsx" }),
  agent("h7", "done"),
  agent("stale-yokosuka", "dead", { updated_at_ms: NOW - 9 * DAY }),
  agent("stale-miyakonojo", "dead", { updated_at_ms: NOW - 12 * DAY }),
  agent("studio/a1", "working", { kind: "codex", activity: "cargo test" }),
];

const item = (id: string, worktreeId: string, kind: AttentionItem["kind"], message: string, patch: Partial<AttentionItem> = {}): AttentionItem => ({
  id,
  worktree_id: worktreeId,
  pane_id: null,
  level: "attention",
  message,
  created_at_ms: NOW - 10 * DAY,
  viewed_at_ms: null,
  kind,
  url: null,
  agent_kind: null,
  resolved_at_ms: null,
  ...patch,
});

const ATTENTION: AttentionItem[] = [
  item("c-yoko", "stale-yokosuka", "checkpoint", "A renamed", { viewed_at_ms: NOW - 9 * DAY }),
  item("c-miya", "stale-miyakonojo", "checkpoint", "A renamed", { viewed_at_ms: NOW - 11 * DAY }),
  item("w-higa", "h3", "waiting", "Allow the edit of Sidebar.tsx?", { pane_id: "h3-p", created_at_ms: NOW - 3 * MIN }),
];

const CONFIG = { shell: "/bin/zsh", font_family: "Menlo, monospace", font_size: 12, scrollback_lines: 1000, editor_command: [], branch_prefix: "you/", keybindings: {}, agents: {}, hooks: [], notifications: { desktop: true, sounds: false }, sleep_after_minutes: 30, predictive_echo: "auto", theme: { name: "slab-dark", light: "slab-light", dark: "slab-dark", colors: {} } } as unknown as Config;

function seed(): void {
  setState({
    ...getState(),
    loaded: true,
    connected: true,
    repos: [HOLLY, TOMO, API],
    worktrees: [...HOLLY_SPACES, ...STALE, ...TOMO_SPACES, ...LOOSE, ...REMOTE],
    machines: [{ name: "studio", target: "you@studio", state: "connected", problem: null, host_name: "Studio", version: "0.1.0" }],
    agents: Object.fromEntries(AGENTS.map((a) => [a.pane_id, a])),
    attention: ATTENTION,
    config: CONFIG,
    ui: { ...defaultUi, view: "worktree", activeWorktreeId: "h0", sidebarSort: "name", pinned: ["t-flat", "l-notes"] },
  });
}

const patchAgent = (paneId: string, patch: Partial<AgentPresence>) => {
  const agents = getState().agents;
  setState({ agents: { ...agents, [paneId]: { ...agents[paneId], ...patch } } });
};

const TURN: Partial<AgentPresence>[] = [
  { state: "working", activity: "Read app/src/rowModel.ts", seen: false },
  { state: "done", activity: undefined, seen: false },
  { state: "idle", seen: true },
];

/** Store changes that the daemon would send. Each one runs with no input, so every shift that it makes counts. */
const STEPS: Record<string, () => void> = {
  turn: () => {
    const a = getState().agents["h24-p"];
    const at = TURN.findIndex((t) => t.state === a.state);
    patchAgent("h24-p", TURN[(at + 1) % TURN.length]);
  },
  ticker: () => patchAgent("h5-p", { activity: `Edit app/src/styles/sidebar.css line ${Math.round(Math.random() * 400)}` }),
  wait: () => patchAgent("h17-p", getState().agents["h17-p"].state === "waiting" ? { state: "idle", seen: true } : { state: "waiting", updated_at_ms: Date.now() }),
  asks: () => patchAgent("h3-p", getState().agents["h3-p"].state === "waiting" ? { state: "idle", seen: true } : { state: "waiting", updated_at_ms: Date.now() }),
  dirty: () => setState({ worktrees: getState().worktrees.map((w) => (w.id === "h18" && w.git ? { ...w, git: { ...w.git, dirty: !w.git.dirty } } : w)) }),
  reset: seed,
};

declare global {
  interface Window {
    sidebarLab?: { theme: (file: ThemeFile) => void; step: (name: string) => void; steps: string[] };
  }
}

/** The sidebar alone, open and minimal, with a large fixture: two repos, loose spaces, pins, a second machine, and stale needs. */
export function SidebarLab() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    seed();
    window.sidebarLab = {
      theme: (file) => {
        const config = { ...CONFIG, theme: { name: file.name, light: "slab-light", dark: "slab-dark", colors: {} } } as Config;
        setState({ config, themes: [...getState().themes.filter((t) => t.name !== file.name), file] });
        applyTheme(document.documentElement, resolveTheme(config.theme, file.scheme === "dark", getState().themes));
      },
      step: (name) => STEPS[name]?.(),
      steps: Object.keys(STEPS),
    };
    setReady(true);
    return () => {
      delete window.sidebarLab;
    };
  }, []);
  if (!ready) return null;
  return (
    <div className="sidebar-lab" style={{ display: "flex", gap: 24, padding: 16, height: "100%", boxSizing: "border-box", background: "var(--canvas, var(--bg))" }}>
      <div className="app" data-lab="open" style={{ ["--left-col" as string]: "300px", ["--right-col" as string]: "0px", width: 300, height: 1100, border: "1px solid var(--line)", overflow: "hidden" }}>
        <Sidebar />
        <BottomStrip left="open" />
      </div>
      <div className="app" data-lab="minimal" style={{ ["--left-col" as string]: "48px", ["--right-col" as string]: "0px", width: 48, height: 1100, border: "1px solid var(--line)", overflow: "hidden" }}>
        <LeftRail />
      </div>
    </div>
  );
}
