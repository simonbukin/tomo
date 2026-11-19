import { describe, expect, it } from "vitest";
import { AWAY_MS, awayFor, FIRST_LOOK_BACK_MS, markOnLeave, sinceLabel, sinceOnReturn, sinceStart, sinceYouLeft, type KindRule, type SinceInput, type SinceItem } from "./sinceYouLeft";
import type { ActivityEvent, AgentPresence, AgentState, AttentionItem } from "./types";

const agent = (pane: string, state: AgentState, over: Partial<AgentPresence> = {}): AgentPresence =>
  ({ pane_id: pane, worktree_id: `w-${pane}`, kind: "claude", state, session_ref: null, authority: "lifecycle", updated_at_ms: 10, pid: null, estimated: false, seen: false, ...over }) as AgentPresence;

const attention = (id: string, kind: AttentionItem["kind"], over: Partial<AttentionItem> = {}): AttentionItem => ({
  id,
  worktree_id: "w1",
  pane_id: `pane-${id}`,
  level: "attention",
  message: `${id} message`,
  created_at_ms: 20,
  viewed_at_ms: null,
  kind,
  url: null,
  agent_kind: null,
  resolved_at_ms: null,
  ...over,
});

const event = (id: string, kind: string, at: number, over: Partial<ActivityEvent> = {}): ActivityEvent =>
  ({ id, kind, occurred_at_ms: at, worktree_id: "w1", pane_id: null, agent_kind: null, title: `${kind} ${id}`, detail: null, payload: {}, attention_id: null, ...over }) as ActivityEvent;

const RULES: Record<string, ReturnType<KindRule>> = { pr_merged: { status: "complete", since: true }, action_crashed: { status: "failed", since: true }, agent_started: { status: "working" } };
const rule: KindRule = (kind) => RULES[kind] ?? {};

const input = (over: Partial<SinceInput> = {}): SinceInput => ({ sinceMs: 100, attention: [], agents: [], activity: [], rule, extra: [], ...over });

const keys = (items: SinceItem[]) => items.map((i) => i.key);

describe("sinceYouLeft", () => {
  it("is empty when nothing needs you and nothing happened", () => {
    expect(sinceYouLeft(input())).toEqual({ now: [], since: [] });
  });

  it("lists what needs you now, whenever it started: a waiting agent, a checkpoint, a crash", () => {
    const agents = [agent("pane-wait", "waiting")];
    const items = [attention("wait", "waiting", { agent_kind: "codex" }), attention("chk", "checkpoint", { created_at_ms: 25 }), attention("crash", "crash", { message: "storybook exited with code 1", created_at_ms: 30 })];
    const { now } = sinceYouLeft(input({ attention: items, agents }));
    expect(now.map((i) => [i.status, i.text])).toEqual([
      ["needs", "chk message"],
      ["needs", "Codex needs you"],
      ["failed", "storybook exited 1"],
    ]);
    expect(now.find((i) => i.text === "Codex needs you")?.go).toEqual({ kind: "space", worktreeId: "w1", paneId: "pane-wait" });
  });

  it("leaves out an answered question and a crash that you looked at", () => {
    const items = [attention("wait", "waiting"), attention("crash", "crash", { viewed_at_ms: 50 })];
    expect(sinceYouLeft(input({ attention: items, agents: [agent("pane-wait", "working")] })).now).toEqual([]);
  });

  it("adds a finished turn and an agent that died unseen, and nothing for one that works or idles", () => {
    const agents = [agent("a", "done"), agent("b", "dead"), agent("c", "dead", { seen: true }), agent("d", "working"), agent("e", "idle")];
    expect(sinceYouLeft(input({ agents })).now.map((i) => [i.key, i.status, i.text])).toEqual([
      ["agent:b", "failed", "Claude exited"],
      ["agent:a", "done", "Claude finished"],
    ]);
  });

  it("shows a waiting agent once, through its attention item, and by itself when it has none", () => {
    const agents = [agent("pane-wait", "waiting"), agent("pane-bare", "waiting")];
    expect(keys(sinceYouLeft(input({ attention: [attention("wait", "waiting")], agents })).now)).toEqual(["attention:wait", "agent:pane-bare"]);
  });

  it("takes only news after the mark, the newest first, and skips kinds that are not news", () => {
    const activity = [event("old", "pr_merged", 90), event("m", "pr_merged", 150), event("c", "action_crashed", 200), event("s", "agent_started", 300), event("x", "something_new", 400)];
    const { since } = sinceYouLeft(input({ activity }));
    expect(since.map((i) => [i.key, i.status])).toEqual([
      ["event:c", "failed"],
      ["event:m", "complete"],
    ]);
  });

  it("does not repeat an event whose attention item already shows in now", () => {
    const crash = attention("crash", "crash");
    const activity = [event("c", "action_crashed", 200, { attention_id: "crash" })];
    const summary = sinceYouLeft(input({ attention: [crash], activity }));
    expect(keys(summary.now)).toEqual(["attention:crash"]);
    expect(summary.since).toEqual([]);
  });

  it("mixes the lines of addons into the news after the mark", () => {
    const extra: SinceItem[] = [
      { key: "review:1", status: "needs", text: "ana asks for your review", worktreeId: null, atMs: 250, go: { kind: "section", id: "reviews" } },
      { key: "review:2", status: "needs", text: "an old request", worktreeId: null, atMs: 50, go: null },
    ];
    expect(keys(sinceYouLeft(input({ extra, activity: [event("m", "pr_merged", 150)] })).since)).toEqual(["review:1", "event:m"]);
  });

  it("opens the address of an event that has one, else its pane", () => {
    const merged = event("m", "pr_merged", 150, { payload: { number: 12, url: "https://github.com/acme/acme/pull/12" } });
    const crash = event("c", "action_crashed", 160, { pane_id: "p9" });
    expect(sinceYouLeft(input({ activity: [merged, crash] })).since.map((i) => i.go)).toEqual([
      { kind: "space", worktreeId: "w1", paneId: "p9" },
      { kind: "url", url: "https://github.com/acme/acme/pull/12" },
    ]);
  });
});

describe("sinceStart", () => {
  it("uses the saved mark, else looks back a fixed time", () => {
    expect(sinceStart(500, 10_000)).toBe(500);
    expect(sinceStart(null, FIRST_LOOK_BACK_MS + 7)).toBe(7);
  });
});

describe("sinceOnReturn", () => {
  it("starts again at the moment the window lost focus, but not after a short look elsewhere", () => {
    expect(sinceOnReturn(100, 5_000, 5_000 + AWAY_MS)).toBe(5_000);
    expect(sinceOnReturn(100, 5_000, 5_000 + AWAY_MS - 1)).toBe(100);
    expect(sinceOnReturn(100, null, 9_999_999)).toBe(100);
  });
});

describe("markOnLeave", () => {
  it("sets the mark only when the person leaves Home, after the first snapshot", () => {
    expect(markOnLeave("home", "worktree", true, 42)).toEqual({ homeSeenMs: 42 });
    expect(markOnLeave("home", "home", true, 42)).toBeNull();
    expect(markOnLeave("worktree", "settings", true, 42)).toBeNull();
    expect(markOnLeave("home", "worktree", false, 42)).toBeNull();
  });
});

describe("sinceLabel", () => {
  it("gives the time today and the day before that", () => {
    const now = new Date(2026, 10, 18, 15, 0).getTime();
    expect(sinceLabel(new Date(2026, 10, 18, 14, 2).getTime(), now)).toBe("14:02");
    expect(sinceLabel(new Date(2026, 10, 17, 18, 10).getTime(), now)).toBe("yesterday 18:10");
    expect(sinceLabel(new Date(2026, 10, 14, 9, 30).getTime(), now)).toBe("Sat 14 Nov 09:30");
  });
});

describe("awayFor", () => {
  it("says how long the person was away in minutes, hours and minutes, or days", () => {
    const MIN = 60_000;
    expect([0, 14, 60, 134, 24 * 60 + 5].map((m) => awayFor(0, m * MIN))).toEqual(["now", "14m", "1h", "2h 14m", "1d"]);
  });
});
