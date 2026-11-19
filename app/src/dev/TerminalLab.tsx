import type { Terminal } from "@xterm/xterm";
import { useEffect, useState } from "react";
import { BottomStrip } from "../shell/BottomStrip";
import { getState, setState, type State } from "../store";
import { TerminalPane } from "../TerminalPane";
import { getTerminal } from "../terminals";
import { applyTheme, resolveTheme } from "../theme";
import type { AgentPresence, AttentionItem, Config, Pane, ThemeFile } from "../types";

const PANE: Pane = {
  id: "lab",
  tab_id: "t1",
  worktree_id: "w1",
  title: "zsh",
  user_title: null,
  cwd: "/Users/you/Projects/tomo",
  cols: 80,
  rows: 24,
  pid: null,
  live: true,
  origin: "live",
  exit_code: null,
  agent: null,
  created_at_ms: 0,
  source: null,
  process_cmd: null,
  kind: "terminal",
  editor: null,
  hook_exit_code: null,
  keep_awake: false,
};

const NOW = Date.now();
const MIN = 60_000;

const claude = (paneId: string, patch: Partial<AgentPresence> = {}): AgentPresence => ({ pane_id: paneId, worktree_id: "w1", kind: "claude", state: "idle", session_ref: "5f1c0de2", authority: "lifecycle", updated_at_ms: NOW - 12 * MIN, pid: null, estimated: false, seen: true, ...patch });

/** One pane for each card of the Lifecycle board. */
const STATES: { id: string; label: string; pane?: Partial<Pane>; agent?: Partial<AgentPresence> | null }[] = [
  { id: "asleep", label: "1 Asleep", agent: { sleep: "asleep" } },
  { id: "waking", label: "2 Waking", agent: { sleep: "waking" } },
  { id: "exited", label: "4 Exited", agent: { state: "exited" } },
  { id: "crashed", label: "4 Crashed", agent: null, pane: { live: false, exit_code: 137 } },
  { id: "resumed", label: "5 Resumed", pane: { origin: "resumed" } },
  { id: "restored", label: "5 Restored", agent: null, pane: { origin: "restored" } },
  { id: "checkpoint", label: "Checkpoint", agent: { state: "waiting" } },
  { id: "jimbo/remote", label: "Remote line down", agent: { state: "working" } },
];

const OUT: Record<string, string> = {
  asleep: "\x1b[32m●\x1b[0m Update(app/src/Sidebar.tsx)\r\n  \x1b[2m⎿  Updated with 14 additions\x1b[0m\r\n\x1b[32m●\x1b[0m Bash(pnpm vitest run)\r\n  \x1b[2m⎿  Tests  48 passed (48)\x1b[0m\r\n\r\nDone. The rows keep one state column.\r\n",
  exited: "\x1b[32m●\x1b[0m Bash(cargo build)\r\n  \x1b[2m⎿  error[E0308]: mismatched types\x1b[0m\r\n\r\nI could not finish the build.\r\n",
  crashed: "\x1b[2m  ⎿  Running tests…\x1b[0m\r\n",
  resumed: "\x1b[2m  ⎿  Tests  48 passed (48)\x1b[0m\r\n\x1b[2m──── before the restart ────\x1b[0m\r\n\x1b[33m✻\x1b[0m \x1b[1mWelcome back. Where were we?\x1b[0m\r\n",
  restored: "\x1b[2m──── before the restart ────\x1b[0m\r\n\x1b[32m~/code/tomo\x1b[0m \x1b[36m❯\x1b[0m ",
  checkpoint: "\x1b[2m●\x1b[0m Tests 48 passed (48)\r\nReady for you to look at.\r\n",
  "jimbo/remote": "  Compiling tomod v0.1.0\r\n  Compiling tomo-cli v0.1.0\r\n   Finished release in 28.06s\r\n",
};

const CHECKPOINT: AttentionItem = { id: "cp", worktree_id: "w1", pane_id: "checkpoint", level: "attention", message: "The sidebar rows are ready. Check the needs-you dismiss.", created_at_ms: NOW - 40 * MIN, viewed_at_ms: null, kind: "checkpoint", url: "http://localhost:5173", agent_kind: "claude", resolved_at_ms: null };

function gridState(): Partial<State> {
  const panes = STATES.map(({ id, pane, agent }) => {
    const presence = agent === null ? null : claude(id, agent);
    return { ...PANE, id, title: id, ...pane, agent: presence };
  });
  return {
    panes: Object.fromEntries(panes.map((p) => [p.id, p])),
    agents: Object.fromEntries(panes.flatMap((p) => (p.agent ? [[p.id, p.agent]] : []))),
    attention: [CHECKPOINT],
    machines: [{ name: "jimbo", target: "you@jimbo", state: "unreachable", problem: null, host_name: "jimbo", version: "0.1.0" }],
  };
}

const config = (scheme: "dark" | "light") =>
  ({ font_family: "Menlo, monospace", font_size: 12, scrollback_lines: 1000, editor_command: [], keybindings: {}, theme: { name: `slab-${scheme}`, light: "slab-light", dark: "slab-dark", colors: {} } }) as unknown as Config;

declare global {
  interface Window {
    lab?: { term: () => Terminal | undefined; write: (text: string) => void; size: (width: number, height: number) => void; theme: (scheme: "dark" | "light" | ThemeFile) => void; grid: () => void; patch: (patch: Partial<State>) => void };
  }
}

/**
 * Dev-only fixture: one real terminal pane in a box of a set size, above the bottom strip.
 * Open the dev server with `#terminal-lab`. `window.lab` reaches the terminal, writes text, and resizes the box;
 * `window.lab.grid()` shows one pane for each state of the Lifecycle board.
 */
export function TerminalLab() {
  const [ready, setReady] = useState(false);
  const [grid, setGrid] = useState(false);
  const [box, setBox] = useState({ width: 900, height: 420 });
  useEffect(() => {
    setState({
      ...getState(),
      loaded: true,
      connected: true,
      config: config("dark"),
      panes: { [PANE.id]: PANE },
      system: { at_ms: 0, cpu_percent: 23, memory_used_bytes: 21e9, memory_total_bytes: 64e9, gpu_percent: 7, vram_used_bytes: null, vram_total_bytes: null, daemon_rss_bytes: 0, top_worktree: null },
    });
    window.lab = {
      term: () => getTerminal(PANE.id)?.term,
      write: (text) => getTerminal(PANE.id)?.term?.write(text),
      size: (width, height) => setBox({ width, height }),
      theme: (scheme) => {
        if (typeof scheme !== "string") {
          const file = scheme;
          const next = { ...config(file.scheme === "light" ? "light" : "dark"), theme: { name: file.name, light: "slab-light", dark: file.name, colors: {} } } as Config;
          setState({ config: next, themes: [...getState().themes.filter((t) => t.name !== file.name), file] });
          applyTheme(document.documentElement, resolveTheme(next.theme, file.scheme === "dark", getState().themes));
          return;
        }
        document.documentElement.dataset.theme = scheme;
        setState({ config: config(scheme) });
      },
      grid: () => {
        setState(gridState());
        setGrid(true);
        window.setTimeout(() => Object.entries(OUT).forEach(([id, text]) => getTerminal(id)?.term?.write(text)), 500);
      },
      patch: (patch) => setState(patch),
    };
    setReady(true);
  }, []);
  if (!ready) return null;
  if (grid)
    return (
      <div className="lab-grid" style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: 16, padding: 16, minHeight: "100vh", background: "var(--canvas)", color: "var(--fg-2)", fontSize: 12 }}>
        {STATES.map((s) => (
          <div key={s.id} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <span>{s.label}</span>
            <div style={{ display: "flex", height: 260 }}>
              <TerminalPane paneId={s.id} active={false} />
            </div>
          </div>
        ))}
      </div>
    );
  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100vh", background: "var(--bg)", ["--left-col" as string]: "240px", ["--right-col" as string]: "280px" }}>
      <div className="lab-box" style={{ display: "flex", width: box.width, height: box.height, boxShadow: "0 0 0 1px var(--line)" }}>
        <TerminalPane paneId={PANE.id} active />
      </div>
      <div style={{ flex: 1 }} />
      <BottomStrip left="open" />
    </div>
  );
}
