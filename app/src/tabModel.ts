import type { AgentPresence } from "./types";

/** The one mark at the end of a tab, in the sidebar's order: waiting, exited, working, done and not seen, a port, unsaved edits. */
export type TabMark =
  | { kind: "state"; mark: "needs" | "failed" | "working" | "done"; title: string }
  | { kind: "port"; port: string; title: string }
  | { kind: "unsaved"; title: string }
  | null;

export interface TabFacts {
  /** The most urgent live agent of the tab. */
  agent: Pick<AgentPresence, "state" | "seen" | "updated_at_ms"> | null;
  /** The lead process stopped with an error: its exit code, when it is known, and when it stopped, when that is known. */
  exited: { code: number | null; atMs: number | null } | null;
  /** A pane-mode hook runs in the tab. */
  hookRunning: boolean;
  /** The port that the tab serves, as `:5173`. */
  port: string | null;
  dirty: boolean;
}

/** `2m ago`, `3h ago`, `just now`. */
export function sinceText(atMs: number, now: number): string {
  const s = Math.max(0, Math.floor((now - atMs) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86_400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86_400)}d ago`;
}

/** `Exited 1, 2m ago`. The code and the time each drop out when they are not known. */
export function exitedText(code: number | null, atMs: number | null, now: number): string {
  return [code === null ? "Exited" : `Exited ${code}`, atMs === null ? null : sinceText(atMs, now)].filter(Boolean).join(", ");
}

export function tabMark(f: TabFacts, now: number): TabMark {
  const state = f.agent?.state;
  if (state === "waiting") return { kind: "state", mark: "needs", title: "Waiting for you" };
  if (state === "dead") return { kind: "state", mark: "failed", title: exitedText(null, f.agent!.updated_at_ms, now) };
  if (f.exited) return { kind: "state", mark: "failed", title: exitedText(f.exited.code, f.exited.atMs, now) };
  if (state === "working" || f.hookRunning) return { kind: "state", mark: "working", title: "Working" };
  if (state === "done" && !f.agent!.seen) return { kind: "state", mark: "done", title: "Done, not seen yet" };
  if (f.port) return { kind: "port", port: f.port, title: `Serves localhost${f.port}` };
  if (f.dirty) return { kind: "unsaved", title: "Unsaved edits" };
  return null;
}

export interface Edges {
  /** Tabs are hidden past the start edge. */
  start: boolean;
  /** Tabs are hidden past the end edge. */
  end: boolean;
}

/** Which edges of the tab strip hide tabs. One pixel of slack keeps a fractional scroll from showing a fade. */
export const scrollEdges = (scrollLeft: number, clientWidth: number, scrollWidth: number): Edges => ({
  start: scrollLeft > 1,
  end: scrollLeft + clientWidth < scrollWidth - 1,
});

export interface Span {
  left: number;
  width: number;
}

/**
 * Where the strip scrolls when an edge arrow is clicked: the next tab that is cut by that edge comes fully into view,
 * clear of the fade. Spans are in the strip's scroll coordinates.
 */
export function scrollStep(spans: readonly Span[], scrollLeft: number, clientWidth: number, side: "start" | "end", fade: number): number {
  const view = { from: scrollLeft + fade, to: scrollLeft + clientWidth - fade };
  if (side === "end") {
    const next = spans.find((s) => s.left + s.width > view.to + 1);
    return next ? next.left + next.width - clientWidth + fade : scrollLeft;
  }
  const prev = [...spans].reverse().find((s) => s.left < view.from - 1);
  return prev ? Math.max(0, prev.left - fade) : scrollLeft;
}
