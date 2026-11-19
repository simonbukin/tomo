import { describe, expect, it } from "vitest";
import { eventMatches, parseBinding } from "./keys";
import { agentTime, bindingFromEvent, clashOf, configPrompt, configRows, hookState, hooksPrompt, hoursLabel, machinePrompt, machineState, shortcutRows, splitList, swapWrites, tildePath, tildePaths, unusedAgents } from "./settingsModel";
import type { ActivityEvent, AgentKind, Config, IntegrationStatus, Machine } from "./types";

const press = (key: string, code: string, mods: Partial<KeyboardEvent> = {}) => ({ key, code, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...mods }) as KeyboardEvent;

describe("bindingFromEvent", () => {
  it("writes text that the keybinding parser matches against the same press", () => {
    const presses = [
      press("d", "KeyD", { metaKey: true, shiftKey: true }),
      press("{", "BracketLeft", { metaKey: true, shiftKey: true }),
      press("ArrowLeft", "ArrowLeft", { metaKey: true, altKey: true }),
      press("∂", "KeyD", { altKey: true }),
      press(",", "Comma", { metaKey: true }),
      press("Enter", "Enter", { metaKey: true, shiftKey: true }),
      press("F5", "F5"),
    ];
    presses.forEach((e) => {
      const text = bindingFromEvent(e);
      expect(text, e.code).not.toBeNull();
      expect(eventMatches(e, parseBinding(text!)!), text!).toBe(true);
    });
    expect(bindingFromEvent(presses[0])).toBe("mod+shift+d");
    expect(bindingFromEvent(presses[1])).toBe("mod+shift+[");
    expect(bindingFromEvent(presses[2])).toBe("mod+alt+left");
    expect(bindingFromEvent(presses[4])).toBe("mod+,");
  });

  it("waits while only modifiers are down and refuses plain typing keys", () => {
    expect(bindingFromEvent(press("Meta", "MetaLeft", { metaKey: true }))).toBeNull();
    expect(bindingFromEvent(press("h", "KeyH"))).toBeNull();
    expect(bindingFromEvent(press("H", "KeyH", { shiftKey: true }))).toBeNull();
    expect(bindingFromEvent(press(" ", "Space", { metaKey: true }))).toBeNull();
  });
});

describe("splitList", () => {
  it("drops empty entries", () => {
    expect(splitList(" node_modules, target ,,dist ", /[\s,]+/)).toEqual(["node_modules", "target", "dist"]);
    expect(splitList("   ", /\s+/)).toEqual([]);
  });
});

describe("shortcuts", () => {
  const bindings = { palette: "mod+k", new_space: "mod+n", next_tab: "mod+shift+right" };
  const labels = { palette: "Command palette", new_space: "New space", next_tab: "Next tab" };

  it("filter by the command name or the keys, in the order of the names", () => {
    expect(shortcutRows(bindings, labels, "").map((r) => r.id)).toEqual(["palette", "new_space", "next_tab"]);
    expect(shortcutRows(bindings, labels, "space").map((r) => r.id)).toEqual(["new_space"]);
    expect(shortcutRows(bindings, labels, "⌘K").map((r) => r.id)).toEqual(["palette"]);
    expect(shortcutRows({ toggle_right: "mod+alt+b" }, {}, "")[0].label).toBe("Toggle right");
  });

  it("name the command a new key clashes with, and swap the two keys", () => {
    expect(clashOf(bindings, "new_space", "mod+k")).toBe("palette");
    expect(clashOf(bindings, "palette", "mod+k")).toBeNull();
    expect(swapWrites(bindings, "new_space", "mod+k")).toEqual([
      { key: "keybindings.new_space", value: "mod+k" },
      { key: "keybindings.palette", value: "mod+n" },
    ]);
    expect(swapWrites(bindings, "new_space", "mod+j")).toEqual([{ key: "keybindings.new_space", value: "mod+j" }]);
  });
});

describe("the config file section", () => {
  const config = { font_family: "Geist Mono", font_size: 13, scrollback_lines: 10000, predictive_echo: "auto", shell: "/bin/zsh", agents: { claude: { command: "claude", args: ["--model", "opus"] } }, sleep_after_minutes: 60, editor_command: ["zed", "{path}"], branch_prefix: "you/" } as unknown as Config;

  it("shows the values as TOML, and a key with an issue says what is wrong", () => {
    const rows = configRows(config, [
      { level: "error", key: "sleep_after_minutes", message: "must be a number" },
      { level: "warning", key: "states", message: "states are gone" },
    ]);
    expect(rows.find((r) => r.key === "terminal.font_family")?.value).toBe('"Geist Mono"');
    expect(rows.find((r) => r.key === "agents.claude.command")?.value).toBe('["claude", "--model", "opus"]');
    expect(rows.find((r) => r.key === "sleep_after_minutes")).toMatchObject({ value: "60", problem: "must be a number" });
    expect(rows.at(-1)).toEqual({ key: "states", value: "", problem: "states are gone" });
  });

  it("wraps a request with the file's path and where the keys are described", () => {
    const prompt = configPrompt("let idle agents sleep after 2 hours.  ", "~/.config/tomo/config.toml");
    expect(prompt.startsWith("let idle agents sleep after 2 hours. Make the change in my Tomo config file at ~/.config/tomo/config.toml.")).toBe(true);
    expect(prompt).toContain("tomo config check");
  });

  it("writes a home path from ~", () => {
    expect(tildePath("/Users/you/.config/tomo/config.toml")).toBe("~/.config/tomo/config.toml");
    expect(tildePath("/home/you")).toBe("~");
    expect(tildePath("/etc/tomo/config.toml")).toBe("/etc/tomo/config.toml");
    expect(tildePath("/srv/me/.config/tomo/config.toml", "/srv/me")).toBe("~/.config/tomo/config.toml");
    expect(tildePath("/srv/meow/config.toml", "/srv/me")).toBe("/srv/meow/config.toml");
  });

  it("writes every home folder inside a text from ~, and leaves other paths", () => {
    expect(tildePaths("hook /Users/you/.config/tomo/hooks/a failed in '/home/you' at /Users/you")).toBe("hook ~/.config/tomo/hooks/a failed in '~' at ~");
    expect(tildePaths("/etc/Users/you and /srv/home/you stay")).toBe("/etc/Users/you and /srv/home/you stay");
  });
});

describe("agent time", () => {
  const ev = (kind: string, pane: string, agent: AgentKind, at: number) => ({ kind, pane_id: pane, agent_kind: agent, occurred_at_ms: at }) as ActivityEvent;
  const H = 3_600_000;

  it("adds each run from its start to its exit, clips to the week, and counts a run still going to now", () => {
    const events = [ev("agent_exited", "p1", "claude", 5 * H), ev("agent_started", "p1", "claude", -2 * H), ev("agent_started", "p2", "codex", 8 * H), ev("agent_started", "p2", "codex", 9 * H), ev("agent_exited", "p3", "pi", 9 * H)];
    expect(agentTime(events, 0, 10 * H)).toEqual({ claude: 5 * H, codex: 2 * H, opencode: 0, pi: 0 });
  });

  it("labels hours, and names the agents that did not run", () => {
    expect(hoursLabel(31 * H)).toBe("31h");
    expect(hoursLabel(40 * 60_000)).toBe("40m");
    expect(unusedAgents({ claude: H, codex: H, opencode: 0, pi: 0 })).toBe("Not used this week: OpenCode, Pi.");
    expect(unusedAgents({ claude: H, codex: H, opencode: H, pi: H })).toBeNull();
  });
});

describe("machines and hooks", () => {
  const m = (state: Machine["state"], rtt_ms?: number) => ({ name: "jimbo", target: "me@jimbo.local", state, problem: null, host_name: null, version: null, rtt_ms }) as Machine;

  it("a connected machine shows its round trip, a login it needs shows in yellow", () => {
    expect(machineState(m("connected", 11))).toEqual({ text: "11 ms", tone: "quiet", dot: "ok" });
    expect(machineState(m("needs_login"))).toMatchObject({ text: "needs login", tone: "warn" });
    expect(machineState(m("unreachable")).tone).toBe("danger");
    expect(machinePrompt("  ")).toContain("me@studio.local");
  });

  it("hooks are installed when Tomo hears the lifecycle, and the prompt names only the missing ones", () => {
    const i = (kind: AgentKind, level: IntegrationStatus["level"], lifecycle: boolean) => ({ kind, level, lifecycle, binary: null, resume: false, reason: null }) as IntegrationStatus;
    const list = [i("claude", "full", true), i("codex", "unavailable", false), i("opencode", "process_only", false), i("pi", "process_only", false)];
    expect(list.map(hookState)).toEqual(["installed", "not found", "not installed", "not installed"]);
    expect(hooksPrompt(list)).toBe("Install the Tomo hooks for OpenCode and Pi, then start each once and check that Tomo sees it working and done.");
    expect(hooksPrompt([list[0]])).toBeNull();
  });
});
