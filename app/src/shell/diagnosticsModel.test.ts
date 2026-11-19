import { describe, expect, it } from "vitest";
import { copyAllText, diagEntries, entriesOf, hookPrompt, hookSummary, problemCount } from "./diagnosticsModel";
import type { Diagnostic, HookRun } from "../types";

const at = (h: number, m: number) => new Date(2026, 10, 19, h, m).getTime();
const run = (event: string, ok: boolean, minute: number, patch: Partial<HookRun> = {}): HookRun => ({ event, command: `~/.config/tomo/hooks/${event}`, worktree_id: "w1", started_at_ms: at(18, minute), duration_ms: 10, exit_code: ok ? 0 : 127, ok, output_tail: ok ? "" : "line one\ntomo-hook: command not found\n", ...patch });
const system: Diagnostic[] = [{ at_ms: at(18, 31), level: "info", source: "daemon", message: "daemon restarted" }];
const issues = [{ level: "error" as const, key: "sleep_after_minutes", message: "must be a number" }];
const hooks = [run("opencode", false, 42), run("agent.idle", true, 41)];
const entries = diagEntries(system, issues, hooks, (id) => (id === "w1" ? "Higashiura" : null));

describe("diagnostics", () => {
  it("puts the config issues first, then the rest newest first", () => {
    expect(entries.map((e) => e.message)).toEqual(["sleep_after_minutes: must be a number", "opencode hook failed in Higashiura", "agent.idle hook ran in Higashiura", "daemon restarted"]);
  });

  it("All leaves out the hook runs that passed; the Hooks tab has them all", () => {
    expect(entriesOf(entries, "all").map((e) => e.tab)).toEqual(["config", "hooks", "system"]);
    expect(entriesOf(entries, "hooks")).toHaveLength(2);
    expect([problemCount(entries, "config"), problemCount(entries, "hooks"), problemCount(entries, "system")]).toEqual([1, 1, 0]);
  });

  it("a failed hook shows its exit and last line, and its prompt carries the output and the hooks docs", () => {
    expect(hookSummary(hooks[0])).toBe("exit 127: tomo-hook: command not found");
    expect(hookSummary(run("x", false, 1, { exit_code: null, output_tail: "" }))).toBe("did not start");
    const prompt = hookPrompt(hooks[0]);
    expect(prompt).toContain("~/.config/tomo/hooks/opencode and exited 127");
    expect(prompt).toContain("tomo-hook: command not found");
    expect(prompt).toContain("docs/hooks.md");
  });

  it("copies every line as plain text", () => {
    const text = copyAllText(entriesOf(entries, "all"));
    expect(text.split("\n")).toEqual(["now   error   sleep_after_minutes: must be a number", "18:42 error   opencode hook failed in Higashiura", "      exit 127: tomo-hook: command not found", "18:31 info    daemon restarted"]);
  });

  it("copies home folders as ~, so a bug report carries no user name", () => {
    const moved = diagEntries([{ at_ms: at(18, 31), level: "warning", source: "daemon", message: "worktree /Users/you/src/acme moved" }], [], [], () => null);
    expect(copyAllText(moved)).toBe("18:31 warning worktree ~/src/acme moved");
  });
});
