import { timeLabel } from "../activityModel";
import { tildePaths } from "../settingsModel";
import type { ConfigIssue, Diagnostic, HookRun } from "../types";

export const DIAG_TABS = ["all", "config", "hooks", "system"] as const;
export type DiagTab = (typeof DIAG_TABS)[number];

export const DIAG_TAB_LABEL: Record<DiagTab, string> = { all: "All", config: "Config", hooks: "Hooks", system: "System" };

export type DiagLevel = "info" | "warning" | "error";

export interface DiagEntry {
  id: string;
  tab: Exclude<DiagTab, "all">;
  /** Null for a config issue: it is true now, not at a moment. */
  at_ms: number | null;
  level: DiagLevel;
  message: string;
  /** A failed hook: what ran and what it printed. */
  hook?: HookRun;
}

const configEntry = (i: ConfigIssue, n: number): DiagEntry => ({ id: `config-${n}-${i.key}`, tab: "config", at_ms: null, level: i.level === "error" ? "error" : "warning", message: `${i.key}: ${i.message}` });

/** `opencode hook failed in Higashiura`, or `the agent.waiting hook ran` for a run that passed. */
function hookMessage(r: HookRun, spaceName: (id: string) => string | null): string {
  const space = r.worktree_id ? spaceName(r.worktree_id) : null;
  const where = space ? ` in ${space}` : "";
  return r.ok ? `${r.event} hook ran${where}` : `${r.event} hook failed${where}`;
}

const hookEntry =
  (spaceName: (id: string) => string | null) =>
  (r: HookRun, n: number): DiagEntry => ({ id: `hook-${r.started_at_ms}-${n}`, tab: "hooks", at_ms: r.started_at_ms, level: r.ok ? "info" : "error", message: hookMessage(r, spaceName), hook: r });

const systemEntry = (d: Diagnostic, n: number): DiagEntry => ({ id: `system-${d.at_ms}-${n}`, tab: "system", at_ms: d.at_ms, level: d.level, message: d.message });

/** Every entry, newest first. A config issue is true now, so it leads. */
export function diagEntries(system: readonly Diagnostic[], issues: readonly ConfigIssue[], hooks: readonly HookRun[], spaceName: (id: string) => string | null): DiagEntry[] {
  const timed = [...system.map(systemEntry), ...hooks.map(hookEntry(spaceName))].sort((a, b) => (b.at_ms ?? 0) - (a.at_ms ?? 0));
  return [...issues.map(configEntry), ...timed];
}

/** The entries of a tab. All leaves out the hook runs that passed: they are only news on the Hooks tab. */
export const entriesOf = (entries: readonly DiagEntry[], tab: DiagTab): DiagEntry[] => entries.filter((e) => (tab === "all" ? e.tab !== "hooks" || e.level !== "info" : e.tab === tab));

/** The count a tab shows: the problems in it, or nothing. */
export function problemCount(entries: readonly DiagEntry[], tab: DiagTab): number {
  return tab === "all" || tab === "system" ? 0 : entries.filter((e) => e.tab === tab && e.level !== "info").length;
}

/** The first line of what a hook printed, with its exit code in front. */
export function hookSummary(r: HookRun): string {
  const line = r.output_tail.trim().split("\n").filter(Boolean).pop() ?? "";
  const code = r.exit_code != null ? `exit ${r.exit_code}` : "did not start";
  return line ? `${code}: ${line}` : code;
}

/** The prompt that hands a failed hook to an agent, with its output and where hooks are described. */
export function hookPrompt(r: HookRun): string {
  const code = r.exit_code != null ? `exited ${r.exit_code}` : "did not start";
  const output = r.output_tail.trim() || "(no output)";
  return `Fix this Tomo hook. On ${r.event} it ran ${r.command} and ${code}. Its output:\n${output}\ndocs/hooks.md in the Tomo repository describes hooks, and tomo hooks log shows the recent runs.`;
}

/** The entries as plain text, one per line, for a bug report. Home folders read as `~`. */
export function copyAllText(entries: readonly DiagEntry[]): string {
  return entries
    .map((e) => {
      const head = `${e.at_ms == null ? "now  " : timeLabel(e.at_ms)} ${e.level.padEnd(7)} ${e.message}`;
      return tildePaths(e.hook && !e.hook.ok ? `${head}\n      ${hookSummary(e.hook)}` : head);
    })
    .join("\n");
}
