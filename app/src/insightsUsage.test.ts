import { describe, expect, it } from "vitest";
import { featureKey, featureLabel, featureUsage } from "./insightsUsage";
import type { InsightEvent } from "./generated";

const ev = (name: string, at_ms: number, source = "app", props: InsightEvent["props"] = {}): InsightEvent => ({ name, at_ms, source, props });

describe("feature usage", () => {
  it("counts each command and each Settings section as its own feature", () => {
    expect(featureKey(ev("command.ran", 1, "app", { command: "new_tab", via: "key" }))).toBe("command:new_tab");
    expect(featureKey(ev("settings.section", 1, "app", { section: "keyboard" }))).toBe("settings:keyboard");
    expect(featureKey(ev("palette.opened", 1))).toBe("palette.opened");
  });

  it("orders by use, splits the person from agents and the CLI, and keeps the last time", () => {
    const events = [ev("command.ran", 5, "app", { command: "new_tab" }), ev("call.pane_swap", 7, "agent"), ev("command.ran", 9, "cli", { command: "new_tab" }), ev("palette.opened", 3)];
    expect(featureUsage(events)).toEqual([
      { key: "command:new_tab", count: 2, byYou: 1, byAgents: 1, lastMs: 9 },
      { key: "call.pane_swap", count: 1, byYou: 0, byAgents: 1, lastMs: 7 },
      { key: "palette.opened", count: 1, byYou: 1, byAgents: 0, lastMs: 3 },
    ]);
  });

  it("names a feature by its command label, else by plain words", () => {
    const labels: Record<string, string> = { new_tab: "New tab" };
    expect(featureLabel("command:new_tab", (id) => labels[id])).toBe("New tab");
    expect(featureLabel("command:reopen_space", (id) => labels[id])).toBe("Reopen space");
    expect(featureLabel("settings:keyboard", () => undefined)).toBe("Settings, Keyboard");
    expect(featureLabel("call.pane_swap", () => undefined)).toBe("Pane swap call");
    expect(featureLabel("palette.opened", () => undefined)).toBe("Palette");
  });
});
