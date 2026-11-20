import type { InsightEvent } from "./generated";

/** One feature and how often it was used: by the person in the app, and by agents and the CLI. */
export interface FeatureUse {
  key: string;
  count: number;
  byYou: number;
  byAgents: number;
  lastMs: number;
}

/** A command is its own feature, and so is each Settings section; every other event counts under its name. */
export function featureKey(e: Pick<InsightEvent, "name" | "props">): string {
  const prop = (k: string) => (typeof e.props[k] === "string" ? (e.props[k] as string) : null);
  if (e.name === "command.ran" && prop("command")) return `command:${prop("command")}`;
  if (e.name === "settings.section" && prop("section")) return `settings:${prop("section")}`;
  return e.name;
}

const BY_AGENTS = new Set(["agent", "cli"]);

/** Features by use, the most used first, then the most recent. */
export function featureUsage(events: readonly InsightEvent[]): FeatureUse[] {
  const uses = events.reduce<Record<string, FeatureUse>>((acc, e) => {
    const key = featureKey(e);
    const was = acc[key] ?? { key, count: 0, byYou: 0, byAgents: 0, lastMs: 0 };
    const agent = BY_AGENTS.has(e.source);
    return { ...acc, [key]: { key, count: was.count + 1, byYou: was.byYou + (agent ? 0 : 1), byAgents: was.byAgents + (agent ? 1 : 0), lastMs: Math.max(was.lastMs, e.at_ms) } };
  }, {});
  return Object.values(uses).sort((a, b) => b.count - a.count || b.lastMs - a.lastMs || a.key.localeCompare(b.key));
}

const EVENT_LABEL: Record<string, string> = {
  "view.opened": "Views opened",
  "ui.changed": "Layout changed",
  "menu.opened": "Menus opened",
  "menu.chose": "Menu items picked",
  "palette.opened": "Palette",
  "inspector.section": "Panel sections",
  "theme.picked": "Theme picked",
};

const words = (id: string) => id.replace(/[_.]/g, " ").replace(/^\w/, (c) => c.toUpperCase());

/** A name a person reads: a command's label, a Settings section, a daemon call by its words, else the event's. */
export function featureLabel(key: string, commandLabel: (id: string) => string | undefined): string {
  if (key.startsWith("command:")) return commandLabel(key.slice(8)) ?? words(key.slice(8));
  if (key.startsWith("settings:")) return `Settings, ${words(key.slice(9))}`;
  if (key.startsWith("call.")) return `${words(key.slice(5))} call`;
  return EVENT_LABEL[key] ?? words(key);
}
