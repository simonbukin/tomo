import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { TabFacts } from "./tabModel";
import type { AgentState } from "./types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(() => Promise.resolve(null)) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(() => Promise.resolve(() => {})) }));

const { aPane, aTab } = await import("./test-fixtures");
const { hookStatus } = await import("./glyphs");
const { reorderTabs } = await import("./layoutModel");
const { tabMenu } = await import("./menus");
const { LayoutDnd } = await import("./LayoutDnd");
const { TabBar } = await import("./Tabs");
const { exitedText, scrollEdges, scrollStep, tabMark } = await import("./tabModel");
const { invoke } = await import("@tauri-apps/api/core");
const rpcCalls = (method: string) => vi.mocked(invoke).mock.calls.filter(([cmd, args]) => cmd === "rpc" && (args as { method: string }).method === method).map(([, args]) => (args as { params: unknown }).params);
const store = await import("./store");

const hook = { kind: "hook", id: "worktree.created", label: "Setup" };
const setup = aTab({ id: "s", title: "Setup", position: 0, pinned: true, is_active: false, layout: { type: "leaf", pane_id: "ps" }, active_pane_id: "ps" });
const shell = aTab({ id: "t", title: "Tab 1", position: 1, layout: { type: "leaf", pane_id: "pt" }, active_pane_id: "pt" });

const initial = store.getState();
beforeEach(() => {
  store.setState({
    ...initial,
    panes: { ps: aPane({ id: "ps", tab_id: "s", source: hook }), pt: aPane({ id: "pt", tab_id: "t" }) },
    tabs: { w1: [setup, shell] },
    ui: { ...initial.ui, view: "worktree", activeWorktreeId: "w1" },
  });
});
afterEach(cleanup);

const bar = () =>
  render(
    <LayoutDnd>
      <TabBar worktreeId="w1" />
    </LayoutDnd>,
  ).container;

describe("the tab strip", () => {
  it("shows a sun for a kept-awake agent at rest and zzz while it sleeps", () => {
    const agent = (patch: object) => ({ pt: { pane_id: "pt", worktree_id: "w1", kind: "claude", state: "idle", seen: true, updated_at_ms: 0, sleep: null, ...patch } });
    store.setState({ panes: { ...store.getState().panes, pt: aPane({ id: "pt", tab_id: "t", keep_awake: true }) }, agents: agent({}) as never });
    expect(bar().querySelector('.tab:not(.tab-pinned) [data-mark="awake"]')).not.toBeNull();
    cleanup();
    store.setState({ panes: { ...store.getState().panes, pt: aPane({ id: "pt", tab_id: "t" }) }, agents: agent({ sleep: "asleep" }) as never });
    expect(bar().querySelector('.tab:not(.tab-pinned) [data-mark="sleeping"]')).not.toBeNull();
  });

  it("draws a pinned tab first as an icon with its title only in the accessible name", () => {
    const tabs = [...bar().querySelectorAll(".tab")];
    expect(tabs.map((t) => t.classList.contains("tab-pinned"))).toEqual([true, false]);
    expect(tabs[0]).toHaveAttribute("aria-label", "Setup");
    expect(tabs[0].querySelector(".tab-title")).toBeNull();
    expect(tabs[0].querySelector(".tab-close")).toBeNull();
    expect(tabs[1].querySelector(".tab-title")).toHaveTextContent("zsh");
  });

  it("marks a running setup hook as working and a failed one as dead", () => {
    expect(bar().querySelector(".tab-pinned .tab-pin-mark")).toHaveAttribute("data-mark", "working");
    cleanup();
    store.setState({ panes: { ...store.getState().panes, ps: aPane({ id: "ps", tab_id: "s", source: hook, hook_exit_code: 2 }) } });
    const mark = bar().querySelector(".tab-pinned .tab-pin-mark");
    expect(mark).toHaveAttribute("data-mark", "failed");
    expect(mark).toHaveAttribute("title", "Exited 2");
  });

  it("shows no mark for a plain shell, and keeps an empty slot that the close button takes on hover", () => {
    const shellTab = bar().querySelectorAll(".tab")[1];
    expect(shellTab.querySelector(".state")).toBeNull();
    expect(shellTab.querySelector(".tab-trail .tab-mark")).toBeEmptyDOMElement();
    expect(shellTab.querySelector(".tab-trail .tab-close")).toHaveAccessibleName("Close tab");
  });

  it("draws a rule between the pinned tabs and the rest", () => {
    const track = bar().querySelector(".tabbar")!;
    expect([...track.children].map((c) => c.className.split(" ")[0])).toEqual(["glide", "tab", "tab-pin-rule", "tab"]);
  });

  it("puts the port of a served app at the end of its tab", () => {
    const endpoint = { id: "1:5173", worktree_id: "w1", pane_id: "pt", action_id: null, source: null, pid: 1, process: "node", protocol: "http", status: 200, probing: false, host: "localhost", port: 5173, label: null, discovered_at_ms: 0 };
    store.setState({ endpoints: { w1: [endpoint] } } as never);
    expect(bar().querySelectorAll(".tab")[1].querySelector(".tab-port")).toHaveTextContent(":5173");
  });

  it("renames in place: Return keeps the name, Escape drops it", async () => {
    vi.mocked(invoke).mockClear();
    const container = bar();
    const user = userEvent.setup();
    await user.dblClick(container.querySelectorAll(".tab")[1]);
    const input = screen.getByRole("textbox", { name: "Tab name" });
    await user.clear(input);
    await user.type(input, "server{Escape}");
    expect(rpcCalls("tab_rename")).toEqual([]);
    await user.dblClick(container.querySelectorAll(".tab")[1]);
    await user.clear(screen.getByRole("textbox", { name: "Tab name" }));
    await user.type(screen.getByRole("textbox", { name: "Tab name" }), "server{Enter}");
    expect(rpcCalls("tab_rename")).toEqual([{ tab_id: "t", title: "server" }]);
  });
});

describe("the new tab button", () => {
  it("starts the last pick on a click, and a terminal when there is none", async () => {
    vi.mocked(invoke).mockClear();
    const user = userEvent.setup();
    bar();
    await user.click(screen.getByRole("button", { name: "New tab" }));
    expect(rpcCalls("tab_create")).toEqual([{ worktree_id: "w1", title: null }]);
    expect(store.getState().ui.newTabPick).toBe("terminal");
  });

  it("opens the list on a rest, agents by number, then the terminal, with the last pick marked", async () => {
    store.setState({ ui: { ...store.getState().ui, newTabPick: "codex" } });
    bar();
    await userEvent.setup().hover(screen.getByRole("button", { name: "New tab" }));
    const items = await screen.findAllByRole("menuitem", {}, { timeout: 1500 });
    expect(items.map((i) => i.textContent)).toEqual(["Claude Code1", "Codex2", "OpenCode3", "Pi4", "TerminalT"]);
    expect(items[1]).toHaveClass("menu-item-last");
  });

  it("leaves typing in a terminal alone while the list is open on a rest", async () => {
    vi.mocked(invoke).mockClear();
    const user = userEvent.setup();
    bar();
    const terminal = document.body.appendChild(document.createElement("textarea"));
    terminal.focus();
    await user.hover(screen.getByRole("button", { name: "New tab" }));
    await screen.findAllByRole("menuitem", {}, { timeout: 1500 });
    await new Promise((r) => requestAnimationFrame(r));
    expect(document.activeElement).toBe(terminal);
    expect(screen.getAllByRole("menuitem")).toHaveLength(5);
    await user.keyboard("1t");
    expect(terminal.value).toBe("1t");
    expect(rpcCalls("tab_create")).toEqual([]);
    expect(store.getState().ui.newTabPick).toBeUndefined();
    terminal.remove();
  });

  it("opens the list from the keyboard with ArrowDown, picks by key there, and hands focus back", async () => {
    vi.mocked(invoke).mockClear();
    const user = userEvent.setup();
    bar();
    const plus = screen.getByRole("button", { name: "New tab" });
    plus.focus();
    await user.keyboard("{ArrowDown}");
    await screen.findAllByRole("menuitem", {}, { timeout: 1500 });
    await new Promise((r) => requestAnimationFrame(r));
    expect(document.activeElement?.closest(".new-tab-menu")).not.toBeNull();
    await user.keyboard("2");
    expect(store.getState().ui.newTabPick).toBe("codex");
    expect(document.activeElement).toBe(plus);
  });
});

describe("tabMark", () => {
  const facts = (patch: Partial<TabFacts>): TabFacts => ({ agent: null, exited: null, hookRunning: false, port: null, dirty: false, ...patch });
  const agent = (state: AgentState, seen = false) => ({ state, seen, updated_at_ms: 0 });
  const kind = (f: TabFacts) => {
    const m = tabMark(f, 120_000);
    return m === null ? null : m.kind === "state" ? m.mark : m.kind;
  };

  it("shows one mark, in the sidebar's order", () => {
    expect(kind(facts({ agent: agent("waiting"), exited: { code: 1, atMs: 0 }, port: ":5173", dirty: true }))).toBe("needs");
    expect(kind(facts({ agent: agent("working"), exited: { code: 1, atMs: 0 } }))).toBe("failed");
    expect(kind(facts({ agent: agent("working"), port: ":5173" }))).toBe("working");
    expect(kind(facts({ agent: agent("done"), port: ":5173" }))).toBe("done");
    expect(kind(facts({ agent: agent("done", true), port: ":5173", dirty: true }))).toBe("port");
    expect(kind(facts({ dirty: true }))).toBe("unsaved");
    expect(kind(facts({ agent: agent("idle") }))).toBeNull();
  });

  it("puts the exit code and the time in the red dot's tooltip", () => {
    expect(tabMark(facts({ exited: { code: 1, atMs: 0 } }), 120_000)).toMatchObject({ mark: "failed", title: "Exited 1, 2m ago" });
    expect(tabMark(facts({ agent: agent("dead") }), 30_000)).toMatchObject({ mark: "failed", title: "Exited, just now" });
    expect(exitedText(null, null, 0)).toBe("Exited");
  });
});

describe("the tab strip scroll", () => {
  const spans = [0, 1, 2, 3, 4].map((i) => ({ left: i * 100, width: 90 }));

  it("fades an edge only when tabs hide past it", () => {
    expect(scrollEdges(0, 300, 300)).toEqual({ start: false, end: false });
    expect(scrollEdges(0, 300, 490)).toEqual({ start: false, end: true });
    expect(scrollEdges(190, 300, 490)).toEqual({ start: true, end: false });
  });

  it("brings the next cut tab fully into view, clear of the fade", () => {
    expect(scrollStep(spans, 0, 300, "end", 32)).toBe(90 + 200 - 300 + 32);
    expect(scrollStep(spans, 190, 300, "start", 32)).toBe(200 - 32);
    expect(scrollStep(spans, 0, 300, "start", 32)).toBe(0);
  });
});

describe("hookStatus", () => {
  const run = (patch: Parameters<typeof aPane>[0]) => hookStatus(aPane({ source: hook, ...patch }));
  it("maps the exit of the hook command onto the marks", () => {
    expect(run({})).toBe("working");
    expect(run({ hook_exit_code: 0 })).toBe("done");
    expect(run({ hook_exit_code: 1 })).toBe("failed");
    expect(run({ live: false, exit_code: 3 })).toBe("failed");
    expect(run({ live: false, exit_code: null })).toBeNull();
    expect(hookStatus(aPane({ hook_exit_code: 1 }))).toBeNull();
  });
});

describe("pinned order", () => {
  const tabs = [aTab({ id: "p", pinned: true }), aTab({ id: "a", position: 1 }), aTab({ id: "b", position: 2 })];
  it("keeps a move inside its own group, like the daemon", () => {
    expect(reorderTabs(tabs, "b", 0).map((t) => t.id)).toEqual(["p", "b", "a"]);
    expect(reorderTabs(tabs, "p", 2).map((t) => t.id)).toEqual(["p", "a", "b"]);
  });

  it("offers pin or unpin and no move across the boundary", () => {
    store.setState({ tabs: { w1: tabs } });
    const labels = (id: string) => tabMenu(tabs.find((t) => t.id === id)!, () => {}).flatMap((i) => ("label" in i ? [[i.label, !!i.disabled]] : []));
    expect(labels("p")).toContainEqual(["Unpin tab", false]);
    expect(labels("p")).toContainEqual(["Move right", true]);
    expect(labels("a")).toContainEqual(["Pin tab", false]);
    expect(labels("a")).toContainEqual(["Move left", true]);
    expect(labels("a")).toContainEqual(["Move right", false]);
  });
});
