import { describe, expect, it } from "vitest";
import type { MenuEntry, MenuItem } from "./components/ui";
import { allActions } from "./actions";
import { tidySeparators } from "./components/ui/menuItems";
import { editorName, inboxRowMenu, lastNewTabPick, newTabItems, paneMenu, tabMenu, terminalMenu, toggledTag, worktreeMenu } from "./menus";
import { getState, setState, type State } from "./store";
import type { Pane, Tab, Worktree } from "./types";

const labels = (items: MenuItem[]) => items.map((it) => ("separator" in it ? "—" : it.label));
const entry = (items: MenuItem[], label: string) => items.find((it): it is MenuEntry => !("separator" in it) && it.label === label)!;

const leaf = (pane_id: string) => ({ type: "leaf", pane_id });
const worktree = { id: "w1", name: "aogashima", repo_id: "r1", path: "/src/aogashima", branch: "feat/x", exists: true, archived_at_ms: null, archiving: false, is_main: false, metadata: { tags: ["ui"], display_name: null } } as unknown as Worktree;
const tabs = [
  { id: "t1", worktree_id: "w1", title: "one", position: 0, is_active: true, active_pane_id: "p1", layout: { type: "split", id: "s1", direction: "horizontal", ratio: 0.5, first: leaf("p1"), second: leaf("p2") } },
  { id: "t2", worktree_id: "w1", title: "two", position: 1, is_active: false, active_pane_id: "p3", layout: leaf("p3") },
] as unknown as Tab[];
const pane = (id: string, tab_id: string, extra: Partial<Pane> = {}) => ({ id, tab_id, worktree_id: "w1", title: id, cwd: `/src/aogashima/${id}`, agent: null, kind: "terminal", url: null, keep_awake: false, ...extra }) as unknown as Pane;

const base = getState();
const state = {
  ...base,
  worktrees: [worktree],
  tabs: { w1: tabs },
  panes: {
    p1: pane("p1", "t1", { agent: { session_ref: "sess-1", state: "idle", kind: "claude" } as Pane["agent"] }),
    p2: pane("p2", "t1"),
    p3: pane("p3", "t2"),
  },
  config: { keybindings: { new_terminal: "mod+d", close_pane: "mod+w" }, editor_command: ["zed", "{path}"] },
  ui: { ...base.ui, view: "worktree", activeWorktreeId: "w1" },
} as unknown as State;

describe("worktree menu", () => {
  it("groups the actions as the Menus board draws them", () => {
    expect(labels(worktreeMenu(worktree, state))).toEqual(["Open", "New", "—", "Pin", "Rename…", "Icon…", "Tags", "—", "Open in Zed", "Reveal in Finder", "Copy", "—", "Archive…"]);
  });

  it("says what Close space and Archive keep, and only Archive is red", () => {
    const menu = worktreeMenu({ ...worktree, tab_count: 2 }, state);
    expect(entry(menu, "Close space…").hint).toBe("keeps files");
    expect(entry(menu, "Archive…").hint).toBe("keeps branch");
    expect(menu.filter((it) => !("separator" in it) && it.danger).map((it) => (it as MenuEntry).label)).toEqual(["Archive…"]);
  });

  it("opens New one level deeper, with the same list as the tab row's + flyout", () => {
    const sub = entry(worktreeMenu(worktree, state), "New").submenu!;
    expect(labels(sub)).toEqual(["Claude Code", "Codex", "OpenCode", "Pi", "—", "Terminal"]);
    expect(sub.flatMap((it) => ("separator" in it ? [] : [it.accel]))).toEqual(["1", "2", "3", "4", "t"]);
    expect(labels(sub)).toEqual(labels(newTabItems("w1")));
  });

  it("marks the pick a click on the + starts, and only the + flyout remembers a pick", () => {
    const marked = newTabItems("w1", { marked: "codex" }).flatMap((it) => ("separator" in it || !it.className ? [] : [it.label]));
    expect(marked).toEqual(["Codex"]);
    setState({ ui: { ...getState().ui, newTabPick: undefined } });
    entry(entry(worktreeMenu(worktree, state), "New").submenu!, "Pi").run!();
    expect(getState().ui.newTabPick).toBeUndefined();
    entry(newTabItems("w1", { remember: true }), "Pi").run!();
    expect(getState().ui.newTabPick).toBe("pi");
  });

  it("falls back to the terminal for a missing or unknown saved pick", () => {
    expect(lastNewTabPick("codex")).toBe("codex");
    expect(lastNewTabPick(undefined)).toBe("terminal");
    expect(lastNewTabPick("gemini")).toBe("terminal");
  });

  it("disables New on an archived space", () => {
    const sub = entry(worktreeMenu({ ...worktree, archived_at_ms: 1 }, state), "New");
    expect(sub.disabled).toBe(true);
    expect(sub.submenu!.every((it) => "separator" in it || it.disabled)).toBe(true);
  });

  it("copies path, branch, and worktree id, and skips a missing branch", () => {
    expect(labels(entry(worktreeMenu(worktree, state), "Copy").submenu!)).toEqual(["Path", "Branch", "Worktree ID"]);
    expect(labels(entry(worktreeMenu({ ...worktree, branch: null }, state), "Copy").submenu!)).toEqual(["Path", "Worktree ID"]);
  });

  it("lists known tags as checks with an edit item", () => {
    const tags = entry(worktreeMenu(worktree, state), "Tags").submenu!;
    expect(labels(tags)).toEqual(["ui", "—", "Edit tags…"]);
    expect(entry(tags, "ui").checked).toBe(true);
  });

  it("puts Dismiss on top above a rule for an Inbox row", () => {
    expect(labels(inboxRowMenu(worktree, () => {}, state)).slice(0, 3)).toEqual(["Dismiss", "—", "Open"]);
  });
});

describe("tab menu", () => {
  it("has rename, pin, move, and close, with move disabled at the edges", () => {
    const first = tabMenu(tabs[0], () => {}, state);
    expect(labels(first)).toEqual(["Rename", "Pin tab", "—", "Move left", "Move right", "—", "Close", "Close others"]);
    expect(entry(first, "Move left").disabled).toBe(true);
    expect(entry(first, "Move right").disabled).toBe(false);
    expect(entry(tabMenu(tabs[1], () => {}, state), "Move right").disabled).toBe(true);
  });
});

describe("terminal menu", () => {
  const ops = (hasSelection: boolean) => ({ hasSelection, copy: () => {}, paste: () => {}, selectAll: () => {}, clear: () => {} });

  it("puts the edit commands first, then the pane's own menu", () => {
    const menu = terminalMenu("p1", ops(true), state);
    expect(labels(menu).slice(0, 5)).toEqual(["Copy", "Paste", "Select all", "Clear scrollback", "—"]);
    expect(labels(menu).slice(5)).toEqual(labels(paneMenu("p1", state)));
  });

  it("offers copy only with a selection", () => {
    expect(entry(terminalMenu("p1", ops(false), state), "Copy").disabled).toBe(true);
    expect(entry(terminalMenu("p1", ops(true), state), "Copy").disabled).toBe(false);
  });
});

describe("pane menu", () => {
  it("has no split items: one tab holds one pane", () => {
    const menu = paneMenu("p1", state);
    expect(labels(menu)).toEqual(["Rename…", "Copy", "—", "Kill process tree", "Close"]);
    expect(labels(entry(menu, "Copy").submenu!)).toEqual(["Folder", "Session ID"]);
    expect(labels(tidySeparators(paneMenu("p3", state)))).toEqual(["Rename…", "Copy", "—", "Kill process tree", "Close"]);
  });

  it("offers wake for a sleeping agent", () => {
    const asleep = { ...state, agents: { p1: { pane_id: "p1", state: "idle", sleep: "asleep" } } } as unknown as State;
    expect(labels(paneMenu("p1", asleep)).slice(0, 2)).toEqual(["Wake", "—"]);
    expect(labels(paneMenu("p1", state))).not.toContain("Wake");
  });

  it("offers no split, zoom, or pane move anywhere", () => {
    expect(labels(worktreeMenu(worktree, state))).not.toContain("Split right");
    setState(state);
    const ids = allActions({ withUnoffered: true }).map((a) => a.id);
    setState(base);
    ["new_terminal", "split_vertical", "zoom_pane", "equalize_panes", "rotate_split", "move_pane_left", "focus_left"].forEach((id) => expect(ids).not.toContain(id));
  });

  it("shows shortcuts only on the focused pane", () => {
    expect(entry(paneMenu("p1", state), "Close").shortcut).toBe("⌘W");
    expect(entry(paneMenu("p2", state), "Close").shortcut).toBeUndefined();
  });
});

describe("tab menu of an agent", () => {
  const agent = (patch: object) => ({ ...state, agents: { p1: { pane_id: "p1", kind: "claude", state: "idle", ...patch } } }) as unknown as State;

  it("puts keep awake and sleep now before close", () => {
    const menu = tabMenu(tabs[0], () => {}, agent({}));
    expect(labels(menu).slice(-6)).toEqual(["—", "Keep awake", "Sleep now", "—", "Close", "Close others"]);
    expect(entry(menu, "Keep awake").checked).toBe(false);
    expect(entry(menu, "Sleep now").disabled).toBe(false);
  });

  it("greys sleep now while the agent works, and drops both items for an agent that ended", () => {
    expect(entry(tabMenu(tabs[0], () => {}, agent({ state: "working" })), "Sleep now").disabled).toBe(true);
    expect(labels(tabMenu(tabs[0], () => {}, agent({ state: "exited" })))).not.toContain("Keep awake");
  });
});

describe("helpers", () => {
  it("names the editor from the command", () => {
    expect(editorName(["zed", "{path}"])).toBe("zed");
    expect(editorName(["open", "-a", "Visual Studio Code"])).toBe("Visual Studio Code");
    expect(editorName(["/usr/local/bin/cursor", "--wait"])).toBe("cursor");
    expect(editorName([])).toBe("editor");
  });

  it("toggles a tag without changing the input", () => {
    const tags = ["a", "b"];
    expect(toggledTag(tags, "a")).toEqual(["b"]);
    expect(toggledTag(tags, "c")).toEqual(["a", "b", "c"]);
    expect(tags).toEqual(["a", "b"]);
  });
});

describe("a space of another machine", () => {
  it("copies the path there in place of Finder, and opens the editor on that machine", () => {
    const remote = { ...worktree, id: "studio/w9", path: "/home/you/api" } as Worktree;
    const items = labels(worktreeMenu(remote, state));
    expect(items).toContain("Copy path on studio");
    expect(items).toContain("Open in Zed on studio");
    expect(items).not.toContain("Reveal in Finder");
  });
});
