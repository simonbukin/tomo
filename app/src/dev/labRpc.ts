const MIN = 60_000;
const HOUR = 60 * MIN;

const started = (pane: string, kind: string, at: number) => ({ kind: "agent_started", occurred_at_ms: at, pane_id: pane, agent_kind: kind });
const exited = (pane: string, kind: string, at: number) => ({ kind: "agent_exited", occurred_at_ms: at, pane_id: pane, agent_kind: kind });

const activity = (now: number) =>
  [started("a1", "claude", now - 40 * HOUR), exited("a1", "claude", now - 9 * HOUR), started("a2", "opencode", now - 20 * HOUR), exited("a2", "opencode", now - 8 * HOUR), started("a3", "codex", now - 7 * HOUR), exited("a3", "codex", now - HOUR)].map((e, i) => ({
    id: `lab-${i}`,
    worktree_id: "higashiura",
    title: e.kind,
    detail: null,
    payload: null,
    attention_id: null,
    ...e,
  }));

const used = (name: string, times: number, source: string, props: Record<string, string> = {}) => ({ name, times, source, props });

const usage = (now: number) =>
  [
    used("command.ran", 46, "app", { command: "new_tab" }),
    used("palette.opened", 38, "app"),
    used("command.ran", 21, "app", { command: "home" }),
    used("call.pane_swap", 17, "agent"),
    used("command.ran", 12, "app", { command: "toggle_left_sidebar" }),
    used("menu.opened", 9, "app", { menu: "row" }),
    used("command.ran", 6, "cli", { command: "new_tab" }),
    used("settings.section", 4, "app", { section: "appearance" }),
    used("theme.picked", 2, "app", { theme: "catppuccin-frappe" }),
  ].flatMap((u, i) => Array.from({ length: u.times }, (_, n) => ({ at_ms: now - (i * 7 + n) * 37 * MIN, name: u.name, source: u.source, props: u.props })));

const replies = (now: number): Record<string, unknown> => ({
  status: {
    protocol: 1,
    version: "0.1.0",
    daemon_pid: 4242,
    session_id: "lab",
    started_at_ms: now - 3 * HOUR,
    socket_path: "/Users/you/.config/tomo/tomod.sock",
    data_dir: "/Users/you/.config/tomo",
    repos: 2,
    worktrees: 11,
    panes: 4,
    live_panes: 4,
    agents: 11,
    clients: 1,
    integrations: { claude_hooks: true, codex_hooks: true, pi_extension: false, opencode_plugin: false },
    home: "/Users/you",
  },
  config_check: [{ level: "error", key: "sleep_after_minutes", message: '"sixty" must be a number' }],
  integrations_status: [
    { kind: "claude", level: "full", binary: "/usr/local/bin/claude", lifecycle: true, resume: true, reason: null },
    { kind: "codex", level: "full", binary: "/usr/local/bin/codex", lifecycle: true, resume: true, reason: null },
    { kind: "opencode", level: "process_only", binary: "/usr/local/bin/opencode", lifecycle: false, resume: false, reason: "the plugin is not installed" },
    { kind: "pi", level: "process_only", binary: "/usr/local/bin/pi", lifecycle: false, resume: false, reason: "the extension is not installed" },
  ],
  activity_list: activity(now),
  insights_events: usage(now),
  insights_report: { since_ms: now - 7 * 24 * HOUR, first_ms: now - 30 * 24 * HOUR, counts: [], unused: ["command:reopen_space", "command:import_session", "command:toggle_right_sidebar", "palette.opened"] },
  diagnostics_list: [
    { at_ms: now - 11 * MIN, level: "info", source: "daemon", message: "daemon restarted; 6 tabs resumed, 1 restored" },
    { at_ms: now - 100 * MIN, level: "info", source: "machines", message: "jimbo connected, Tomo 0.1.0" },
  ],
  hook_log: [
    { event: "opencode", command: "~/.config/tomo/hooks/opencode", worktree_id: "higashiura", started_at_ms: now - 9 * MIN, duration_ms: 12, exit_code: 127, ok: false, output_tail: "tomo-hook: command not found" },
    { event: "pi", command: "~/.config/tomo/hooks/pi", worktree_id: "jimbo/beppu", started_at_ms: now - 53 * MIN, duration_ms: 30, exit_code: 1, ok: false, output_tail: "pi: no session" },
  ],
  branch_list: [
    { name: "main", remote: null, upstream: "origin/main", committed_at_ms: now - HOUR },
    { name: "fix/pane-resume-offset", remote: null, upstream: "origin/fix/pane-resume-offset", committed_at_ms: now - 2 * HOUR },
    { name: "feat/ports-panel", remote: "origin", upstream: null, committed_at_ms: now - 3 * HOUR },
  ],
});

/** Dev-only: answers the daemon calls the lab surfaces read, from fixtures, and refuses the rest as if no daemon ran. */
export function installLabRpc(): void {
  const answers = replies(Date.now());
  const invoke = (cmd: string, args: { method?: string } = {}) =>
    cmd === "rpc" && args.method && args.method in answers ? Promise.resolve(answers[args.method]) : Promise.reject({ code: "unavailable", message: "no daemon in the lab" });
  Object.assign(window, { __TAURI_INTERNALS__: { invoke } });
}
