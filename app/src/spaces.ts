import type { AgentPresence, Pane, Tab, Worktree } from "./types";

export const LOOSE_GROUP = "spaces";

export const machineOf = (id: string): string | null => {
  const at = id.indexOf("/");
  return at < 0 ? null : id.slice(0, at);
};

export const looseGroup = (machine: string | null): string => (machine ? `${LOOSE_GROUP}@${machine}` : LOOSE_GROUP);

export const isLooseGroup = (key: string): boolean => key === LOOSE_GROUP || key.startsWith(`${LOOSE_GROUP}@`);

/** A space is open while it has tabs. The one on screen counts too, so it does not vanish while its first tab starts. */
export const isOpenSpace = (w: Worktree, activeId: string | null): boolean => !w.archived_at_ms && (w.tab_count > 0 || w.id === activeId);

/** Spaces to open again: closed ones, the most recently used first. */
export const closedSpaces = (list: readonly Worktree[]): Worktree[] =>
  list.filter((w) => !w.archived_at_ms && w.tab_count === 0 && w.exists).sort((a, b) => (b.last_active_ms ?? 0) - (a.last_active_ms ?? 0));

/** A name the daemon gives a new tab: `Tab 3`. */
const DEFAULT_TAB_TITLE = /^Tab \d+$/;

/** A tab holds one terminal, so it shows the name the person gave it, or else what runs in it. */
export function tabLabel(tab: Pick<Tab, "title">, lead: Pick<Pane, "user_title" | "title" | "agent" | "cwd"> | undefined): string {
  if (!DEFAULT_TAB_TITLE.test(tab.title)) return tab.title;
  const running = lead?.user_title || (lead?.agent && lead.agent.state !== "exited" ? lead.agent.kind : null) || lead?.title;
  return running || lead?.cwd.split("/").filter(Boolean).pop() || tab.title;
}

/** The letter on a space's avatar: the first letter or digit of its name. */
export const avatarLetter = (name: string): string => (name.match(/[\p{L}\p{N}]/u)?.[0] ?? "·").toUpperCase();

/** One of 8 hues for a space's avatar, stable for its id. A theme decides what each hue looks like. */
export const avatarHue = (id: string): number => ([...id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % 8) + 1;

/** What the status bar says about the space on screen: its branch, if any, and how many agents run in it. */
export function spaceStatus(w: Worktree, agents: readonly AgentPresence[]): { branch: string | null; agents: number } {
  const branch = w.git?.branch ?? w.branch ?? null;
  return { branch, agents: agents.filter((a) => a.worktree_id === w.id && a.state !== "exited").length };
}
