import { describe, expect, it } from "vitest";
import { agoLabel, barTone, barWords, checkpointFor, notedOrigins, orderedActions, originNoteOn, originSince, paneLife, paneLook, signalOf, tabExtra, type PaneFacts } from "./paneBarModel";
import { rowErrorText } from "./rowErrorModel";
import { toastActions, toastStack } from "./shell/toastStack";
import type { AttentionItem, Pane } from "./types";
import type { Toast } from "./store";

const NOW = 10 * 60 * 60_000;
const MIN = 60_000;

const facts = (patch: Partial<PaneFacts> = {}): PaneFacts => ({
  pane: { live: true, exit_code: null, origin: "live" },
  agent: { kind: "claude", state: "idle", sleep: undefined, updated_at_ms: NOW - 12 * MIN, session_ref: "s1" },
  machine: null,
  checkpoint: null,
  originNote: false,
  goneSince: null,
  daemonLost: false,
  ...patch,
});
const agent = (patch: object) => ({ ...facts().agent!, ...patch });

describe("paneLife: one bar, the most urgent fact wins", () => {
  it("shows no bar for a live pane", () => {
    expect(paneLife(facts())).toBeNull();
  });

  it("says asleep and waking, with the agent's name", () => {
    expect(paneLife(facts({ agent: agent({ sleep: "asleep" }) }))).toEqual({ kind: "asleep", agent: "claude" });
    expect(paneLife(facts({ agent: agent({ sleep: "waking" }) }))).toEqual({ kind: "waking", agent: "claude" });
  });

  it("tells an agent that ended as asked from one that crashed", () => {
    expect(paneLife(facts({ agent: agent({ state: "exited" }) }))).toEqual({ kind: "exited", at: NOW - 12 * MIN, code: null, agent: "claude", session: "s1" });
    expect(paneLife(facts({ agent: agent({ state: "dead" }) }))).toMatchObject({ kind: "crashed", signal: null, session: "s1" });
  });

  it("reads a signal from the exit code of a plain pane", () => {
    expect(paneLife(facts({ agent: null, pane: { live: false, exit_code: 137, origin: "live" }, goneSince: NOW }))).toEqual({ kind: "crashed", at: NOW, signal: 9, agent: null, session: null });
    expect(paneLife(facts({ agent: null, pane: { live: false, exit_code: 2, origin: "live" } }))).toEqual({ kind: "exited", at: null, code: 2, agent: null, session: null });
    expect(signalOf(130)).toBe(2);
    expect(signalOf(1)).toBeNull();
    expect(signalOf(null)).toBeNull();
  });

  it("notes a restored or resumed pane while its note shows", () => {
    expect(paneLife(facts({ pane: { live: true, exit_code: null, origin: "resumed" }, originNote: true }))).toEqual({ kind: "resumed", agent: "claude" });
    expect(paneLife(facts({ agent: null, pane: { live: true, exit_code: null, origin: "restored" }, originNote: true }))).toEqual({ kind: "restored", agent: null });
    expect(paneLife(facts({ pane: { live: true, exit_code: null, origin: "resumed" } }))).toBeNull();
  });

  it("ends the note when it was read, or ten seconds after the pane came back, for every pane", () => {
    expect(originNoteOn("restored", false, NOW - 9_000, NOW)).toBe(true);
    expect(originNoteOn("restored", false, NOW - 10_000, NOW)).toBe(false);
    expect(originNoteOn("resumed", true, NOW, NOW)).toBe(false);
    expect(originNoteOn("restored", false, null, NOW)).toBe(false);
    expect(originNoteOn("live", false, NOW, NOW)).toBe(false);
  });

  it("dates a pane of this Mac from the daemon's start, so a reload does not bring the note back", () => {
    expect(originSince(false, NOW - 60_000, NOW)).toBe(NOW - 60_000);
    expect(originSince(false, null, NOW)).toBe(NOW);
    expect(originSince(true, NOW - 60_000, NOW)).toBe(NOW);
  });

  it("records the first sight of each pane that came back once, and forgets a closed pane", () => {
    const back = { id: "p1", origin: "restored" as const };
    const first = notedOrigins({}, [back, { id: "p2", origin: "live" }], NOW);
    expect(first).toEqual({ p1: NOW });
    expect(notedOrigins(first, [back], NOW + 5_000)).toEqual({ p1: NOW });
    expect(notedOrigins(first, [], NOW + 5_000)).toEqual({});
  });

  it("puts a lost line first, then a review request, over every other state", () => {
    const checkpoint = { id: "c1", message: "look", created_at_ms: NOW - 40 * MIN, url: null };
    const asleep = facts({ agent: agent({ sleep: "asleep" }), checkpoint });
    expect(paneLife(asleep)).toMatchObject({ kind: "checkpoint", agent: "claude", itemId: "c1" });
    expect(paneLife({ ...asleep, machine: { name: "jimbo", state: "unreachable" } })).toEqual({ kind: "unreachable", machine: "jimbo", state: "unreachable" });
    expect(paneLife(facts({ machine: { name: "jimbo", state: "connected" } }))).toBeNull();
  });

  it("shows no bar while the daemon link is lost, so no Resume or Restart is offered", () => {
    expect(paneLife(facts({ agent: agent({ state: "dead" }), daemonLost: true }))).toBeNull();
    expect(paneLife(facts({ agent: null, pane: { live: false, exit_code: 1, origin: "live" }, daemonLost: true }))).toBeNull();
    expect(paneLife(facts({ machine: { name: "jimbo", state: "unreachable" }, daemonLost: true }))).toBeNull();
  });
});

describe("the bar's words and tone", () => {
  it("uses the words of the Lifecycle board, with no dot separators", () => {
    const words = (life: Parameters<typeof barWords>[0]) => barWords(life, NOW);
    expect(words({ kind: "asleep", agent: "claude" })).toEqual({ word: "Asleep", detail: "press any key to wake claude" });
    expect(words({ kind: "waking", agent: "claude" })).toEqual({ word: "Waking claude", detail: "same session" });
    expect(words({ kind: "exited", at: NOW - 12 * MIN, code: null, agent: "claude", session: null })).toEqual({ word: "Exited 12m ago", detail: null });
    expect(words({ kind: "crashed", at: NOW - 2 * MIN, signal: 9, agent: "claude", session: null })).toEqual({ word: "Crashed 2m ago", detail: "signal 9" });
    expect(words({ kind: "resumed", agent: "claude" })).toEqual({ word: "Resumed after a restart", detail: "claude picked up its session" });
    expect(words({ kind: "restored", agent: null }).detail).toBe("the old process was gone; a new shell in the same folder");
    expect(words({ kind: "checkpoint", agent: "claude", message: "m", at: NOW - 40 * MIN, url: null, itemId: "c" })).toEqual({ word: "claude asks for a review", detail: "40m" });
    expect(words({ kind: "unreachable", machine: "jimbo", state: "unreachable" }).word).toBe("jimbo is unreachable");
    expect(words({ kind: "unreachable", machine: "jimbo", state: "needs_login" }).word).toBe("jimbo needs a login");
  });

  it("is yellow when it waits on you, red when the line is gone, blue when it comes back", () => {
    expect(barTone({ kind: "checkpoint", agent: "claude", message: "m", at: 0, url: null, itemId: "c" })).toBe("wait");
    expect(barTone({ kind: "unreachable", machine: "jimbo", state: "unreachable" })).toBe("gone");
    expect(barTone({ kind: "waking", agent: "claude" })).toBe("back");
    expect(barTone({ kind: "exited", at: null, code: null, agent: null, session: null })).toBe("neutral");
  });

  it("dims what is not live, and takes no keys while the line is gone", () => {
    expect(paneLook(null, false)).toEqual({ dim: false, inert: false });
    expect(paneLook(null, true)).toEqual({ dim: true, inert: true });
    expect(paneLook({ kind: "unreachable", machine: "jimbo", state: "connecting" }, false)).toEqual({ dim: true, inert: true });
    expect(paneLook({ kind: "asleep", agent: "claude" }, false)).toEqual({ dim: true, inert: false });
    expect(paneLook({ kind: "resumed", agent: "claude" }, false)).toEqual({ dim: false, inert: false });
  });

  it("counts time in short words", () => {
    expect(agoLabel(NOW - 20_000, NOW)).toBe("just now");
    expect(agoLabel(NOW - 12 * MIN, NOW)).toBe("12m ago");
    expect(agoLabel(NOW - 3 * 60 * MIN, NOW)).toBe("3h ago");
    expect(agoLabel(NOW - 72 * 60 * MIN, NOW)).toBe("3d ago");
  });

  it("keeps two actions at most, the main one last", () => {
    const run = () => {};
    expect(orderedActions([{ label: "Resume", primary: true, run }, { label: "New session", run }]).map((a) => a.label)).toEqual(["New session", "Resume"]);
    expect(orderedActions([{ label: "a", run }, { label: "b", run }, { label: "c", primary: true, run }]).map((a) => a.label)).toEqual(["b", "c"]);
  });
});

describe("checkpointFor", () => {
  const item = (id: string, patch: Partial<AttentionItem>): AttentionItem => ({ id, worktree_id: "w1", pane_id: "p1", level: "attention", message: id, created_at_ms: 1, viewed_at_ms: null, kind: "checkpoint", url: null, agent_kind: "claude", resolved_at_ms: null, ...patch });

  it("picks the newest open request of the pane", () => {
    const items = [item("old", { created_at_ms: 1 }), item("new", { created_at_ms: 5 }), item("done", { created_at_ms: 9, resolved_at_ms: 10 }), item("wait", { kind: "waiting", created_at_ms: 20 })];
    expect(checkpointFor(items, "p1", "w1", false)?.id).toBe("new");
    expect(checkpointFor(items, "p2", "w1", false)).toBeNull();
  });

  it("gives a request without a pane to the pane on screen in its space", () => {
    const loose = [item("loose", { pane_id: null })];
    expect(checkpointFor(loose, "p2", "w1", true)?.id).toBe("loose");
    expect(checkpointFor(loose, "p2", "w1", false)).toBeNull();
    expect(checkpointFor(loose, "p2", "w2", true)).toBeNull();
  });
});

describe("tabExtra", () => {
  const pane = (patch: Partial<Pane> = {}) => ({ live: true, exit_code: null, origin: "live", keep_awake: false, ...patch }) as Pane;
  const idle = { state: "idle", sleep: undefined, updated_at_ms: NOW - 12 * MIN, seen: true } as const;

  it("shows the red dot for an ended process, with the time in the tooltip", () => {
    expect(tabExtra(pane(), { ...idle, state: "exited" }, false, NOW)).toEqual({ kind: "gone", title: "exited 12m ago" });
    expect(tabExtra(pane(), { ...idle, state: "dead" }, false, NOW)).toEqual({ kind: "gone", title: "crashed 12m ago" });
    expect(tabExtra(pane({ live: false, exit_code: 1 }), undefined, false, NOW)).toEqual({ kind: "gone", title: "exited, code 1" });
  });

  it("shows the blue dot until the restore note was read", () => {
    expect(tabExtra(pane({ origin: "restored" }), undefined, true, NOW)?.kind).toBe("back");
    expect(tabExtra(pane({ origin: "restored" }), undefined, false, NOW)).toBeNull();
  });

  it("shows the sun for a kept-awake agent at rest, and the agent's mark while it works", () => {
    expect(tabExtra(pane({ keep_awake: true }), idle, false, NOW)).toEqual({ kind: "awake" });
    expect(tabExtra(pane({ keep_awake: true }), { ...idle, state: "working" }, false, NOW)).toBeNull();
    expect(tabExtra(pane({ keep_awake: true }), { ...idle, state: "done", seen: false }, false, NOW)).toBeNull();
    expect(tabExtra(pane(), idle, false, NOW)).toBeNull();
  });
});

describe("rowErrorText", () => {
  it("says what failed, then why", () => {
    expect(rowErrorText("archive", "uncommitted changes.")).toBe("Archive failed: uncommitted changes");
    expect(rowErrorText("restore", "")).toBe("Restore failed");
  });
});

describe("toast stack", () => {
  const toast = (id: number): Toast => ({ id, level: "warning", title: `t${id}`, createdAt: id });

  it("shows the three newest, oldest first, and counts the rest", () => {
    const list = [1, 2, 3, 4, 5].map(toast);
    expect(toastStack(list, false)).toEqual({ shown: list.slice(2), more: 2 });
    expect(toastStack(list, true)).toEqual({ shown: list, more: 0 });
    expect(toastStack(list.slice(0, 2), false).more).toBe(0);
  });

  it("keeps two actions and marks the last one as the fix", () => {
    const run = () => {};
    expect(toastActions([{ label: "Open config", run }, { label: "Copy prompt", run }, { label: "extra", run }]).map((a) => [a.action.label, a.fix])).toEqual([["Open config", false], ["Copy prompt", true]]);
    expect(toastActions(undefined)).toEqual([]);
  });
});
