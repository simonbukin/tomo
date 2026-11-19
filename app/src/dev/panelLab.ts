import type { AgentSession, ChangedFile, FileDiff, Pane, ProcessInfo, PullRequest, RuntimeEndpoint, Tab } from "../generated";
import { getState, setState, type State } from "../store";

const MIN = 60_000;
const NOW = Date.now();
const SPACE = "higashiura";
const ROOT = "/Users/you/code/tomo-worktrees/higashiura";

const CHANGES: ChangedFile[] = [
  { path: "app/src/Sidebar.tsx", change: "modified", insertions: 64, deletions: 31 },
  { path: "app/src/styles/sidebar.css", change: "modified", insertions: 40, deletions: 22 },
  { path: "app/src/needsYou.ts", change: "modified", insertions: 18, deletions: 9 },
  { path: "app/src/rowState.ts", change: "added", insertions: 26, deletions: 0 },
  { path: "notes.md", change: "untracked", insertions: 0, deletions: 0 },
];

const CSS_DIFF = `--- a/app/src/styles/sidebar.css
+++ b/app/src/styles/sidebar.css
@@ -18,3 +18,4 @@ .row
-  padding: 6px 8px;
+  padding: 8px 10px;
+  min-height: 44px;
   border-radius: 8px;
@@ -42,6 +43,9 @@ .row-state
   display: grid;
-  grid-template-columns: 22px 1fr auto;
+  grid-template-columns: 22px minmax(0, 1fr) 44px;
+  column-gap: 8px;
   align-items: center;
+  transition: background-color 160ms;
 }
`;

const diffOf = (path: string): FileDiff => {
  const file = CHANGES.find((f) => f.path === path);
  const diff = path.endsWith(".css") ? CSS_DIFF : `--- a/${path}\n+++ b/${path}\n@@ -1,2 +1,2 @@\n-export const old = 1;\n+export const next = 2;\n export {};\n`;
  return { path, diff, insertions: file?.insertions ?? 1, deletions: file?.deletions ?? 1, binary: false };
};

const proc = (pid: number, ppid: number | null, name: string, cmd: string, depth: number, cpu: number): ProcessInfo => ({ pid, ppid, name, cmd, cwd: ROOT, cpu_percent: cpu, rss_bytes: 1e8, start_time_s: 0, worktree_id: SPACE, pane_id: `${SPACE}-claude`, ownership: "owned", depth });

const PROCS: ProcessInfo[] = [
  proc(79002, null, "zsh", "-zsh", 0, 0),
  proc(79910, null, "node", "node /usr/local/bin/pnpm dev", 0, 0),
  proc(79925, 79910, "node", `node ${ROOT}/node_modules/.bin/vite`, 1, 2),
  proc(81203, null, "claude", "claude", 0, 3),
  proc(81377, 81203, "node", `node ${ROOT}/node_modules/.bin/vitest run`, 1, 41),
];

const SESSIONS: AgentSession[] = [
  { kind: "claude", id: "a1b2c3d4", title: "Flat sidebar with one state column", branch: "you/needs-you-dismiss", updated_at_ms: NOW - 4 * MIN, turns: 42, path: "/Users/you/.claude/projects/a1b2c3d4.jsonl" },
  { kind: "codex", id: "e5f6a7b8", title: "Needs-you dismiss path", branch: "you/needs-you-dismiss", updated_at_ms: NOW - 3 * 60 * MIN, turns: 12, path: "/Users/you/.codex/sessions/e5f6a7b8.jsonl" },
];

export const labPr = (patch: Partial<PullRequest> = {}): PullRequest => ({ number: 412, title: "Flat sidebar with one state column", url: "https://github.com/acme/tomo/pull/412", state: "open", draft: false, review_decision: "review_required", mergeable: "mergeable", checks_passed: 12, checks_failed: 0, checks_pending: 0, fetched_at_ms: NOW, head: "you/needs-you-dismiss", tickets: [], updated_at_ms: NOW - 2 * 60 * MIN, touched_ms: NOW - 4 * MIN, ...patch });

const endpoint = (port: number, label: string, process: string): RuntimeEndpoint => ({ id: `${SPACE}:${port}`, worktree_id: SPACE, pane_id: `${SPACE}-dev`, action_id: null, pid: 79925, process, protocol: "http", status: 200, probing: false, host: "localhost", port, all_interfaces: false, label, discovered_at_ms: NOW - 30 * MIN, source: null });

/** A diff tab that `editor_open` with `diff` adds to the lab window, the way the daemon does. */
function openDiffTab(path: string): { pane: Pane; tab: Tab } {
  const s = getState();
  const id = `diff-${path}`;
  const name = path.split("/").pop() ?? path;
  const tabs = s.tabs[SPACE] ?? [];
  const pane = { ...Object.values(s.panes)[0], id, tab_id: `t-${id}`, worktree_id: SPACE, title: `${name} diff`, user_title: null, kind: "editor", agent: null, process_cmd: null, editor: { path, line: 1, col: 1, diff: true } } as Pane;
  const tab: Tab = { id: `t-${id}`, worktree_id: SPACE, title: `${name} diff`, position: tabs.length, layout: { type: "leaf", pane_id: id }, active_pane_id: id, is_active: true, pinned: false };
  setState({ panes: { ...s.panes, [id]: pane }, tabs: { ...s.tabs, [SPACE]: [...tabs.map((t) => ({ ...t, is_active: false })), tab] } });
  return { pane, tab };
}

function fakeRpc(method: string, p: Record<string, unknown>): unknown {
  if (method === "git_changes") return CHANGES;
  if (method === "git_diff") return diffOf(p.path as string);
  if (method === "ps") return PROCS;
  if (method === "session_list") return SESSIONS;
  if (method === "pr_status") return { available: true, reason: null, pr: (getState() as State).prs?.[SPACE]?.pr ?? labPr(), prs: [] };
  if (method === "editor_open" && p.diff) return openDiffTab(p.path as string);
  if (method === "git_summary") return getState().worktrees.find((w) => w.id === SPACE)?.git ?? null;
  return null;
}

/**
 * Dev-only: the right panel's data for `#window-lab`. The store gets the pull request and the ports; the calls the
 * panel makes (changes, a diff, processes, sessions) answer from fixtures. Any call it does not know falls through.
 */
export function installPanelFixtures(): void {
  const host = window as unknown as { __TAURI_INTERNALS__?: { invoke: (cmd: string, args: { method: string; params: Record<string, unknown> }) => Promise<unknown> } };
  const before = host.__TAURI_INTERNALS__?.invoke;
  host.__TAURI_INTERNALS__ = {
    ...host.__TAURI_INTERNALS__,
    invoke: (cmd, args) => {
      if (cmd !== "rpc") return before ? before(cmd, args) : Promise.resolve(null);
      const answer = fakeRpc(args.method, args.params ?? {});
      return answer === null && before ? before(cmd, args) : Promise.resolve(answer);
    },
  };
  setState({
    prs: { [SPACE]: { available: true, reason: null, pr: labPr(), prs: [] } },
    endpoints: { [SPACE]: [endpoint(5173, "vite dev server", "pnpm dev"), endpoint(6006, "storybook", "storybook")] },
    forwards: [{ machine: "jimbo", worktree_id: SPACE, remote_port: 3000, local_port: null, state: "waiting", via: null, problem: null, url: null }],
  });
}
