import { describe, expect, it } from "vitest";
import type { MenuEntry, MenuItem } from "./components/ui";
import { allActions } from "./actions";
import { editorName, paneMenu, spawnMenu, tabMenu, terminalMenu, toggledTag, worktreeMenu } from "./menus";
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
  it("follows the PRD order", () => {
    expect(labels(worktreeMenu(worktree, state))).toEqual(["open", "new tab", "new terminal", "new claude", "new codex", "new pi", "new opencode", "—", "pin", "tags", "rename...", "—", "open in zed", "reveal in finder", "copy", "—", "archive..."]);
  });

  it("copies path, branch, and worktree id, and skips a missing branch", () => {
    expect(labels(entry(worktreeMenu(worktree, state), "copy").submenu!)).toEqual(["path", "branch", "worktree id"]);
    expect(labels(entry(worktreeMenu({ ...worktree, branch: null }, state), "copy").submenu!)).toEqual(["path", "worktree id"]);
  });

  it("lists known tags as checks with an edit item", () => {
    const tags = entry(worktreeMenu(worktree, state), "tags").submenu!;
    expect(labels(tags)).toEqual(["ui", "—", "edit tags..."]);
    expect(entry(tags, "ui").checked).toBe(true);
  });
});

describe("tab menu", () => {
  it("has rename, pin, move, and close, with move disabled at the edges", () => {
    const first = tabMenu(tabs[0], () => {}, state);
    expect(labels(first)).toEqual(["rename", "pin tab", "—", "move left", "move right", "—", "close", "close others"]);
    expect(entry(first, "move left").disabled).toBe(true);
    expect(entry(first, "move right").disabled).toBe(false);
    expect(entry(tabMenu(tabs[1], () => {}, state), "move right").disabled).toBe(true);
  });
});

describe("terminal menu", () => {
  const ops = (hasSelection: boolean) => ({ hasSelection, copy: () => {}, paste: () => {}, selectAll: () => {}, clear: () => {} });

  it("puts the edit commands first, then the pane's own menu", () => {
    const menu = terminalMenu("p1", ops(true), state);
    expect(labels(menu).slice(0, 5)).toEqual(["copy", "paste", "select all", "clear scrollback", "—"]);
    expect(labels(menu).slice(5)).toEqual(labels(paneMenu("p1", state)));
  });

  it("offers copy only with a selection", () => {
    expect(entry(terminalMenu("p1", ops(false), state), "copy").disabled).toBe(true);
    expect(entry(terminalMenu("p1", ops(true), state), "copy").disabled).toBe(false);
  });
});

describe("pane menu", () => {
  it("has rename, copy for cwd and session id, kill, and close", () => {
    const menu = paneMenu("p1", state);
    expect(labels(menu)).toEqual(["rename pane...", "copy", "—", "kill process tree", "close"]);
    expect(labels(entry(menu, "copy").submenu!)).toEqual(["cwd", "session id"]);
  });

  it("offers wake for a sleeping agent", () => {
    const asleep = { ...state, agents: { p1: { pane_id: "p1", state: "idle", sleep: "asleep" } } } as unknown as State;
    expect(labels(paneMenu("p1", asleep)).slice(0, 2)).toEqual(["wake", "—"]);
    expect(labels(paneMenu("p1", state))).not.toContain("wake");
  });

  it("offers no split, zoom, or pane move anywhere", () => {
    expect(labels(spawnMenu("w1", state))).toEqual(["terminal", "claude", "codex", "pi", "opencode"]);
    expect(labels(worktreeMenu(worktree, state))).not.toContain("split right");
    setState(state);
    const ids = allActions({ withUnoffered: true }).map((a) => a.id);
    setState(base);
    ["new_terminal", "split_vertical", "zoom_pane", "equalize_panes", "rotate_split", "move_pane_left", "focus_left"].forEach((id) => expect(ids).not.toContain(id));
  });

  it("shows shortcuts only on the focused pane", () => {
    expect(entry(paneMenu("p1", state), "close").shortcut).toBe("⌘W");
    expect(entry(paneMenu("p2", state), "close").shortcut).toBeUndefined();
  });
});

describe("tab menu of an agent", () => {
  const agent = (patch: object) => ({ ...state, agents: { p1: { pane_id: "p1", kind: "claude", state: "idle", ...patch } } }) as unknown as State;

  it("puts keep awake and sleep now before close", () => {
    const menu = tabMenu(tabs[0], () => {}, agent({}));
    expect(labels(menu).slice(-6)).toEqual(["—", "keep awake", "sleep now", "—", "close", "close others"]);
    expect(entry(menu, "keep awake").checked).toBe(false);
    expect(entry(menu, "sleep now").disabled).toBe(false);
  });

  it("greys sleep now while the agent works, and drops both items for an agent that ended", () => {
    expect(entry(tabMenu(tabs[0], () => {}, agent({ state: "working" })), "sleep now").disabled).toBe(true);
    expect(labels(tabMenu(tabs[0], () => {}, agent({ state: "exited" })))).not.toContain("keep awake");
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
    expect(items).toContain("copy path on studio");
    expect(items).toContain("open in zed on studio");
    expect(items).not.toContain("reveal in finder");
  });
});
