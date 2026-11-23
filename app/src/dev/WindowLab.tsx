import { useEffect, useState } from "react";
import { ShellFrame } from "../App";
import { getState, setState, type State } from "../store";
import { getTerminal } from "../terminals";
import { applyTheme, resolveTheme } from "../theme";
import { defaultUi } from "../uiState";
import { replaceActionSets } from "../addons/actions/state";
import type { ActionSet, RuntimeEndpoint } from "../generated";
import { installPanelFixtures } from "./panelLab";
import { installLabRpc } from "./labRpc";
import type { AgentKind, AgentPresence, AgentState, AttentionItem, Config, GitSummary, Pane, Repo, Tab, ThemeFile, Worktree } from "../types";

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const NOW = Date.now();

const TOMO: Repo = { id: "tomo", path: "/Users/you/code/tomo", name: "tomo", exists: true, remote_url: "git@github.com:acme/tomo.git" };
const NOTES: Repo = { id: "notes", path: "/Users/you/code/notes", name: "notes", exists: true, remote_url: null };

const git = (branch: string, patch: Partial<GitSummary> = {}): GitSummary => ({ branch, head: "abc1234", detached: false, dirty: false, files_changed: 0, untracked: 0, conflicts: 0, insertions: 0, deletions: 0, ahead: 0, behind: 0, upstream: `origin/${branch}`, ...patch });

const space = (id: string, repo: Repo | null, name: string, branch: string | null, patch: Partial<Worktree> = {}): Worktree => ({
  id,
  repo_id: repo?.id ?? "",
  kind: repo ? "worktree" : "loose",
  path: repo ? `/Users/you/code/tomo-worktrees/${name.toLowerCase()}` : `/Users/you/${name}`,
  name,
  branch,
  head: "abc1234",
  detached: false,
  is_main: false,
  exists: true,
  git: branch ? git(branch) : null,
  metadata: { display_name: null, tags: [] },
  last_active_ms: NOW - 30 * MIN,
  first_seen_ms: NOW - 2 * DAY,
  archived_at_ms: null,
  archiving: false,
  tab_count: 1,
  pane_count: 1,
  ...patch,
});

const SPACES: Worktree[] = [
  space("higashiura", TOMO, "Higashiura", "you/needs-you-dismiss", { tab_count: 4, pane_count: 4, last_active_ms: NOW - 4 * MIN, git: git("you/needs-you-dismiss", { dirty: true, files_changed: 6, untracked: 1, insertions: 148, deletions: 62, ahead: 2 }), metadata: { display_name: null, tags: ["sidebar", "ui"] } }),
  space("miyakonojo", TOMO, "Miyakonojō", "you/predictive-echo-marker", { last_active_ms: NOW - 40 * MIN, metadata: { display_name: null, tags: ["ui"] } }),
  space("yokosuka", TOMO, "Yokosuka", "you/satisfying-dark-mode", { last_active_ms: NOW - 12 * MIN }),
  space("nasushiobara", NOTES, "Nasushiobara", "you/static-artifact", { git: git("you/static-artifact", { dirty: true, files_changed: 3, insertions: 354, deletions: 51 }), metadata: { display_name: null, tags: ["docs"] } }),
  space("nanae", TOMO, "Nanae", "fix/pane-resume-offset", { last_active_ms: NOW - DAY }),
  space("mitaka", TOMO, "Mitaka", "feat/ports-panel", { last_active_ms: NOW - 3 * 60 * MIN }),
  space("kirishima", TOMO, "Kirishima", "you/flat-sidebar", { last_active_ms: NOW - 2 * 60 * MIN }),
  space("tochigi", TOMO, "Tochigi", "you/zstd-frames", { last_active_ms: NOW - 5 * 60 * MIN }),
  space("scratch", null, "scratch", null, { last_active_ms: NOW - 3 * 60 * MIN }),
  space("jimbo/oita", TOMO, "Ōita", "feat/linux-units", { last_active_ms: NOW - 12 * MIN }),
  space("jimbo/beppu", TOMO, "Beppu", "feat/remote-echo", { last_active_ms: NOW - DAY }),
  space("kumejima", TOMO, "Kumejima", "you/tab-trail-marks", { tab_count: 0, last_active_ms: NOW - 2 * DAY }),
  space("hachijo", NOTES, "Hachijō", "you/release-notes", { tab_count: 0, last_active_ms: NOW - 5 * DAY, metadata: { display_name: null, tags: ["docs"] } }),
  space("izu", null, "izu", null, { tab_count: 0, last_active_ms: NOW - 9 * DAY }),
];

const agent = (worktreeId: string, kind: AgentKind, state: AgentState, patch: Partial<AgentPresence> = {}): AgentPresence => ({
  pane_id: `${worktreeId}-${kind}`,
  worktree_id: worktreeId,
  kind,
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
  agent("higashiura", "claude", "working", { activity: "Edit app/src/styles/sidebar.css", updated_at_ms: NOW - 4 * MIN }),
  agent("higashiura", "opencode", "done", { updated_at_ms: NOW - 12 * MIN }),
  agent("miyakonojo", "claude", "waiting", { updated_at_ms: NOW - 40 * MIN }),
  agent("yokosuka", "claude", "dead", { updated_at_ms: NOW - 12 * MIN }),
  agent("nasushiobara", "opencode", "done"),
  agent("nanae", "claude", "idle", { seen: true, updated_at_ms: NOW - DAY }),
  agent("mitaka", "codex", "idle", { seen: true, updated_at_ms: NOW - 3 * 60 * MIN }),
  agent("kirishima", "claude", "idle", { seen: true, updated_at_ms: NOW - 2 * 60 * MIN }),
  agent("tochigi", "claude", "idle", { seen: true, updated_at_ms: NOW - 5 * 60 * MIN }),
  agent("jimbo/oita", "claude", "working", { activity: "cargo test", updated_at_ms: NOW - 12 * MIN }),
  agent("jimbo/beppu", "pi", "idle", { seen: true, updated_at_ms: NOW - DAY }),
];

const ATTENTION: AttentionItem[] = [
  { id: "c-miya", worktree_id: "miyakonojo", pane_id: "miyakonojo-claude", level: "attention", message: "The sidebar rows are ready. Check the needs-you dismiss.", created_at_ms: NOW - 40 * MIN, viewed_at_ms: null, kind: "checkpoint", url: null, agent_kind: "claude", resolved_at_ms: null },
];

const pane = (id: string, tabId: string, worktreeId: string, title: string, patch: Partial<Pane> = {}): Pane => ({
  id,
  tab_id: tabId,
  worktree_id: worktreeId,
  title,
  user_title: null,
  cwd: "/Users/you/code/tomo-worktrees/higashiura",
  cols: 100,
  rows: 30,
  pid: 4242,
  live: true,
  origin: "live",
  exit_code: null,
  agent: null,
  created_at_ms: NOW - DAY,
  source: null,
  process_cmd: null,
  kind: "terminal",
  editor: null,
  hook_exit_code: null,
  keep_awake: false,
  ...patch,
});

const tab = (id: string, worktreeId: string, paneId: string, title: string, position: number, active: boolean): Tab => ({ id, worktree_id: worktreeId, title, position, layout: { type: "leaf", pane_id: paneId }, active_pane_id: paneId, is_active: active, pinned: false });

const PANES: Pane[] = [
  pane("higashiura-claude", "t-claude", "higashiura", "claude", { agent: AGENTS[0], process_cmd: "claude" }),
  pane("higashiura-dev", "t-dev", "higashiura", "dev server", { process_cmd: "pnpm dev", source: { kind: "action", id: "dev", label: "Dev" } }),
  pane("higashiura-zsh", "t-zsh", "higashiura", "zsh"),
  pane("higashiura-opencode", "t-opencode", "higashiura", "opencode", { agent: AGENTS[1], process_cmd: "opencode" }),
  pane("higashiura-file", "t-file", "higashiura", "Sidebar.tsx", { kind: "editor", editor: { path: "app/src/Sidebar.tsx", line: 1, col: 1 } as Pane["editor"] }),
];

const TABS: Tab[] = [
  tab("t-claude", "higashiura", "higashiura-claude", "claude", 0, true),
  tab("t-dev", "higashiura", "higashiura-dev", "dev server", 1, false),
  tab("t-zsh", "higashiura", "higashiura-zsh", "zsh", 2, false),
  tab("t-opencode", "higashiura", "higashiura-opencode", "opencode", 3, false),
  tab("t-file", "higashiura", "higashiura-file", "Sidebar.tsx", 4, false),
];

const ACTION_SETS: ActionSet[] = [
  {
    worktree_id: "higashiura",
    actions: [
      { id: "dev", label: "Dev", command: "pnpm dev", mode: "pane", show: "topbar", shortcut: null },
      { id: "storybook", label: "Storybook", command: "pnpm storybook", mode: "pane", show: "topbar", shortcut: null },
    ],
    error: null,
    from_repo: true,
  },
];

const ENDPOINTS: RuntimeEndpoint[] = [
  { id: "4242:5173", worktree_id: "higashiura", pane_id: "higashiura-dev", action_id: "dev", source: null, pid: 4242, process: "node", protocol: "http", status: 200, probing: false, host: "localhost", port: 5173, label: "vite dev server", discovered_at_ms: NOW - 30 * MIN } as unknown as RuntimeEndpoint,
];

export const CLAUDE_OUT = [
  "\x1b[32m●\x1b[0m \x1b[1mRead\x1b[0m(app/src/Sidebar.tsx) \x1b[2m(412 lines)\x1b[0m",
  "\x1b[32m●\x1b[0m \x1b[1mUpdate\x1b[0m(app/src/styles/sidebar.css)",
  "  \x1b[2m⎿\x1b[0m  Updated with \x1b[32m14 additions\x1b[0m and \x1b[31m9 removals\x1b[0m",
  "\x1b[32m●\x1b[0m \x1b[1mBash\x1b[0m(pnpm vitest run sidebar)",
  "  \x1b[2m⎿\x1b[0m  Tests  \x1b[32m48 passed\x1b[0m (48)",
  "",
  "The rows now keep one right column for state.",
  "Next I check the needs-you dismiss path.",
  "",
  "\x1b[38;5;209m✻ Thinking…\x1b[0m \x1b[2m(esc to interrupt)\x1b[0m",
  "",
].join("\r\n");

/** The daemon's default bindings (crates/tomod/src/config.rs, default_keybindings), as a fresh config holds them. */
const KEYBINDINGS = {
  home: "mod+h",
  palette: "mod+k",
  settings: "mod+,",
  next_attention: "mod+shift+a",
  next_needs_you: "mod+j",
  prev_worktree: "mod+shift+[",
  next_worktree: "mod+shift+]",
  new_tab: "mod+t",
  new_space: "mod+n",
  create_worktree: "mod+shift+n",
  close_pane: "mod+w",
  toggle_left_sidebar: "mod+b",
  toggle_right_sidebar: "mod+shift+b",
  next_tab: "mod+shift+right",
  prev_tab: "mod+shift+left",
  move_tab_left: "mod+alt+shift+left",
  move_tab_right: "mod+alt+shift+right",
  reopen_tab: "mod+shift+t",
  open_file: "mod+p",
  editor_save: "mod+s",
};

const CONFIG = { shell: "/bin/zsh", font_family: "Menlo, monospace", font_size: 12, scrollback_lines: 1000, editor_command: ["zed", "{path}"], branch_prefix: "you/", keybindings: KEYBINDINGS, agents: {}, hooks: [], notifications: { desktop: true, sounds: false, dock_badge: true }, sleep_after_minutes: 60, predictive_echo: "auto", theme: { name: "dusk", light: "slab-light", dark: "dusk", colors: {}, look: null } } as unknown as Config;

function seed(): void {
  replaceActionSets(ACTION_SETS);
  setState({
    ...getState(),
    loaded: true,
    connected: true,
    daemonHealth: "healthy",
    repos: [TOMO, NOTES],
    worktrees: SPACES,
    tabs: { higashiura: TABS },
    panes: Object.fromEntries(PANES.map((p) => [p.id, p])),
    machines: [{ name: "jimbo", target: "you@jimbo", state: "connected", problem: null, host_name: "jimbo", version: "0.1.0", rtt_ms: 11 }],
    agents: Object.fromEntries(AGENTS.map((a) => [a.pane_id, a])),
    attention: ATTENTION,
    config: CONFIG,
    endpoints: { higashiura: ENDPOINTS },
    resources: { higashiura: { worktree_id: "higashiura", cpu_percent: 9, rss_bytes: 1.2e9, process_count: 5 } },
    system: { at_ms: NOW, cpu_percent: 9, memory_used_bytes: 22.4e9, memory_total_bytes: 64e9, gpu_percent: 4, vram_used_bytes: null, vram_total_bytes: null, daemon_rss_bytes: 54e6, top_worktree: null },
    ui: { ...defaultUi, view: "worktree", activeWorktreeId: "higashiura", sidebarSort: "recent", pinned: ["kirishima", "tochigi"] },
  } as State);
}

declare global {
  interface Window {
    windowLab?: { theme: (file: ThemeFile) => void; patch: (patch: Partial<State>) => void; ui: (patch: Partial<State["ui"]>) => void; write: (paneId: string, text: string) => void; reset: () => void; state: () => State };
  }
}

/**
 * Dev-only fixture: the whole window, filled from fixtures instead of the daemon, so a headless browser can draw it.
 * Open the dev server with `#window-lab`. `window.windowLab` sets the theme, patches the store and writes to a terminal.
 */
export function WindowLab() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    installLabRpc();
    seed();
    installPanelFixtures();
    const write = (paneId: string, text: string) => getTerminal(paneId)?.term?.write(text);
    window.windowLab = {
      theme: (file) => {
        const config = { ...(getState().config ?? CONFIG), theme: { name: file.name, light: "slab-light", dark: file.name, colors: {} } } as Config;
        setState({ config, themes: [...getState().themes.filter((t) => t.name !== file.name), file] });
        applyTheme(document.documentElement, resolveTheme(config.theme, file.scheme === "dark", getState().themes));
      },
      patch: (patch) => setState(patch),
      ui: (patch) => setState({ ui: { ...getState().ui, ...patch } }),
      write,
      reset: seed,
      state: getState,
    };
    setReady(true);
    const t = window.setTimeout(() => write("higashiura-claude", CLAUDE_OUT), 400);
    return () => {
      window.clearTimeout(t);
      delete window.windowLab;
    };
  }, []);
  return ready ? <ShellFrame /> : null;
}
