import { describeBinding } from "./keys";
import type { ActivityEvent, AgentKind, Config, ConfigIssue, IntegrationStatus, Machine } from "./types";

export const SETTINGS_SECTIONS = ["appearance", "notifications", "keyboard", "machines", "integrations", "insights", "config"] as const;
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

export const SECTION_LABEL: Record<SettingsSection, string> = {
  appearance: "Appearance",
  notifications: "Notifications",
  keyboard: "Keyboard",
  machines: "Machines",
  integrations: "Integrations",
  insights: "Insights",
  config: "Config file",
};

const MODIFIER_KEYS = ["Meta", "Shift", "Alt", "Control", "CapsLock", "Fn", "Dead"];
const ARROWS: Record<string, string> = { arrowleft: "left", arrowright: "right", arrowup: "up", arrowdown: "down" };
const UNSHIFTED: Record<string, string> = { "{": "[", "}": "]", "<": ",", ">": ".", "?": "/", ":": ";", '"': "'", "|": "\\", "~": "`", "_": "-", "+": "=" };

/**
 * The config binding text for a key press, such as `mod+shift+d`, or null while only modifiers are down.
 * A binding needs Cmd, Ctrl, or Alt (or an F key), so it can never swallow ordinary typing in a terminal.
 */
export function bindingFromEvent(e: Pick<KeyboardEvent, "key" | "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">): string | null {
  if (MODIFIER_KEYS.includes(e.key) || e.key === " ") return null;
  const physical = /^Key[A-Z]$/.test(e.code) ? e.code.slice(3).toLowerCase() : /^Digit\d$/.test(e.code) ? e.code.slice(5) : null;
  const lower = e.key.toLowerCase();
  const key = physical ?? ARROWS[lower] ?? UNSHIFTED[lower] ?? lower;
  if (!(e.metaKey || e.ctrlKey || e.altKey) && !/^f\d{1,2}$/.test(key)) return null;
  return [e.metaKey && "mod", e.ctrlKey && "ctrl", e.altKey && "alt", e.shiftKey && "shift", key].filter(Boolean).join("+");
}

export const splitList = (text: string, separator: RegExp): string[] => text.split(separator).map((s) => s.trim()).filter(Boolean);

export interface ShortcutRow {
  id: string;
  label: string;
  binding: string;
}

/** `New worktree` for a command id such as `new_worktree` that no registry label names. */
const commandName = (id: string): string => id.charAt(0).toUpperCase() + id.slice(1).replace(/_/g, " ");

/** The shortcuts whose command name or keys hold every word of `query`, in the order of the labels. */
export function shortcutRows(bindings: Readonly<Record<string, string>>, labels: Readonly<Record<string, string>>, query: string): ShortcutRow[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return Object.entries(bindings)
    .map(([id, binding]) => ({ id, label: labels[id] ?? commandName(id), binding }))
    .filter((r) => words.every((w) => `${r.label} ${r.binding} ${describeBinding(r.binding)}`.toLowerCase().includes(w)))
    .sort((a, b) => a.label.localeCompare(b.label));
}

/** The other command that already has these keys, if one does. */
export const clashOf = (bindings: Readonly<Record<string, string>>, id: string, binding: string): string | null =>
  Object.entries(bindings).find(([other, keys]) => other !== id && keys === binding)?.[0] ?? null;

/** The config writes that give `binding` to `id` and the keys `id` had to the command that clashed. */
export function swapWrites(bindings: Readonly<Record<string, string>>, id: string, binding: string): { key: string; value: string }[] {
  const other = clashOf(bindings, id, binding);
  const mine = { key: `keybindings.${id}`, value: binding };
  return other ? [mine, { key: `keybindings.${other}`, value: bindings[id] }] : [mine];
}

export interface ConfigRow {
  key: string;
  value: string;
  problem: string | null;
}

const tomlValue = (v: unknown): string => (Array.isArray(v) ? `[${v.map(tomlValue).join(", ")}]` : typeof v === "string" ? JSON.stringify(v) : String(v));

/** The settings that only an agent changes, as read-only rows. A key with an issue says what is wrong with it. */
export function configRows(config: Config, issues: readonly ConfigIssue[]): ConfigRow[] {
  const agents = Object.entries(config.agents).map(([name, a]) => [`agents.${name}.command`, [a.command, ...a.args]] as const);
  const shown: (readonly [string, unknown])[] = [
    ["terminal.font_family", config.font_family],
    ["terminal.font_size", config.font_size],
    ["terminal.scrollback_lines", config.scrollback_lines],
    ["terminal.predictive_echo", config.predictive_echo],
    ["shell", config.shell],
    ...agents,
    ["sleep_after_minutes", config.sleep_after_minutes],
    ["editor_command", config.editor_command],
    ["branch_prefix", config.branch_prefix],
  ];
  const problem = (key: string) => issues.find((i) => i.key === key)?.message ?? null;
  const rows = shown.map(([key, v]) => ({ key, value: tomlValue(v), problem: problem(key) }));
  const unshown = issues.filter((i) => !shown.some(([key]) => key === i.key)).map((i) => ({ key: i.key, value: "", problem: i.message }));
  return [...rows, ...unshown];
}

/** A request about config.toml, wrapped so any agent can carry it out with nothing else. */
export function configPrompt(request: string, path: string): string {
  const wish = request.trim().replace(/[.\s]+$/, "");
  return `${wish}. Make the change in my Tomo config file at ${path}. The comments at the top of that file and docs/data-model.md in the Tomo repository describe every key. Keep the comments, then run tomo config check and fix what it reports.`;
}

const AGENT_NAME: Record<AgentKind, string> = { claude: "Claude Code", codex: "Codex", opencode: "OpenCode", pi: "Pi" };
export const AGENT_ORDER: readonly AgentKind[] = ["claude", "codex", "opencode", "pi"];

export const agentName = (kind: AgentKind): string => AGENT_NAME[kind];

/** Milliseconds each agent ran since `since`: from each `agent_started` in a pane to its `agent_exited`, or to now. */
export function agentTime(events: readonly ActivityEvent[], since: number, now: number): Record<AgentKind, number> {
  const zero: Record<AgentKind, number> = { claude: 0, codex: 0, opencode: 0, pi: 0 };
  type Open = Record<string, { kind: AgentKind; from: number }>;
  const ordered = events.filter((e) => e.agent_kind && e.pane_id && (e.kind === "agent_started" || e.kind === "agent_exited")).sort((a, b) => a.occurred_at_ms - b.occurred_at_ms);
  const add = (total: Record<AgentKind, number>, kind: AgentKind, from: number, to: number) => ({ ...total, [kind]: total[kind] + Math.max(0, to - Math.max(from, since)) });
  const { total, open } = ordered.reduce<{ total: Record<AgentKind, number>; open: Open }>(
    (acc, e) => {
      const pane = e.pane_id!;
      const running = acc.open[pane];
      if (e.kind === "agent_started") return running ? acc : { ...acc, open: { ...acc.open, [pane]: { kind: e.agent_kind!, from: e.occurred_at_ms } } };
      if (!running) return acc;
      const { [pane]: _closed, ...rest } = acc.open;
      return { total: add(acc.total, running.kind, running.from, e.occurred_at_ms), open: rest };
    },
    { total: zero, open: {} },
  );
  return Object.values(open).reduce((t, o) => add(t, o.kind, o.from, now), total);
}

const HOUR = 3_600_000;

/** `31h`, or `40m` under an hour. */
export const hoursLabel = (ms: number): string => (ms >= HOUR ? `${Math.round(ms / HOUR)}h` : `${Math.max(1, Math.round(ms / 60_000))}m`);

/** A sentence that names the agents with no time, or null when every agent ran. */
export function unusedAgents(time: Readonly<Record<AgentKind, number>>): string | null {
  const idle = AGENT_ORDER.filter((k) => time[k] === 0).map(agentName);
  return idle.length ? `Not used this week: ${idle.join(", ")}.` : null;
}

export type Tone = "quiet" | "ok" | "warn" | "danger";

/** What a machine row says at its right, and in which tone. A connected machine shows its round trip. */
export function machineState(m: Machine): { text: string; tone: Tone; dot: Tone } {
  switch (m.state) {
    case "connected":
      return { text: m.rtt_ms != null ? `${m.rtt_ms} ms` : "connected", tone: "quiet", dot: "ok" };
    case "connecting":
      return { text: "connecting", tone: "quiet", dot: "quiet" };
    case "needs_login":
      return { text: "needs login", tone: "warn", dot: "warn" };
    case "needs_update":
      return { text: "needs update", tone: "warn", dot: "warn" };
    case "unreachable":
      return { text: "unreachable", tone: "danger", dot: "danger" };
  }
}

/** The prompt that sets up a new machine at `target`. */
export const machinePrompt = (target: string): string =>
  `Set up a new Tomo machine at ${target.trim() || "me@studio.local"}: check SSH, install tomod, add it to Tomo and confirm it connects.`;

/** An agent's hooks are in when Tomo hears its lifecycle; with no binary there is nothing to install. */
export function hookState(i: IntegrationStatus): "installed" | "not installed" | "not found" {
  if (i.level === "unavailable") return "not found";
  return i.lifecycle ? "installed" : "not installed";
}

/** The prompt that installs the hooks Tomo is missing, or null when nothing is missing. */
export function hooksPrompt(list: readonly IntegrationStatus[]): string | null {
  const missing = AGENT_ORDER.filter((k) => list.some((i) => i.kind === k && hookState(i) === "not installed")).map(agentName);
  if (missing.length === 0) return null;
  const names = missing.length === 1 ? missing[0] : `${missing.slice(0, -1).join(", ")} and ${missing[missing.length - 1]}`;
  return `Install the Tomo hooks for ${names}, then start each once and check that Tomo sees it working and done.`;
}

/** The prompt that adds or changes keybindings, in the words a person would use. */
export const keysPrompt = "Make ⌃Tab and ⌃⇧Tab the next and previous tab keys in my Tomo keybindings.";

/** A path under the home folder, written from `~`. Without `home`, a macOS or Linux home folder is assumed. */
export function tildePath(path: string, home?: string): string {
  if (home) return path === home || path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path;
  return path.replace(/^\/(Users|home)\/[^/]+(?=\/|$)/, "~");
}

/** Every macOS or Linux home folder path inside a text, written from `~`: for text that leaves this Mac, such as a bug report. */
export const tildePaths = (text: string): string => text.replace(/(?<![\w.~/-])\/(?:Users|home)\/[^/\s'":]+/g, "~");
