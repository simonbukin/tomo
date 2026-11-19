import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Worktree } from "./types";

vi.mock("./api", async (importOriginal) => ({ ...(await importOriginal<typeof import("./api")>()), rpc: vi.fn(() => Promise.resolve(null)) }));

const { rpc } = await import("./api");
const { WorktreeHeader } = await import("./WorktreeHeader");
const { foldsActions, machineTip } = await import("./headModel");
const { getState, setState } = await import("./store");
const { defaultUi } = await import("./uiState");

const wt = { id: "w1", name: "kobe", repo_id: "r1", path: "/src/kobe", branch: "feat/kobe", head: "abc1234", detached: false, exists: true, archived_at_ms: null, is_main: false, git: null, metadata: { state: null, tags: [], project: null, display_name: null } } as unknown as Worktree;

const initial = getState();
beforeEach(() => {
  vi.mocked(rpc).mockClear();
  setState({
    ...initial,
    loaded: true,
    worktrees: [wt],
    config: { keybindings: { reveal_finder: "mod+shift+f" }, editor_command: ["zed", "{path}"], notifications: { desktop: false, sounds: false } } as never,
    ui: { ...defaultUi, view: "worktree", activeWorktreeId: "w1" },
  });
});
afterEach(cleanup);

describe("worktree header buttons", () => {
  it("opens Finder from a button beside the editor button", async () => {
    const { container } = render(<WorktreeHeader worktree={wt} />);
    const buttons = [...container.querySelectorAll(".actionbar button")].map((b) => b.getAttribute("aria-label") ?? b.textContent);
    expect(buttons).toEqual(["Zed", "Finder", "More actions"]);
    await userEvent.setup().click(screen.getByRole("button", { name: "Finder" }));
    expect(vi.mocked(rpc).mock.calls).toContainEqual(["open_external", { worktree_id: "w1", rel_path: "", target: "finder" }]);
  });

  it("holds who, a rule, then the tabs in one row", () => {
    const { container } = render(<WorktreeHeader worktree={wt} />);
    expect([...container.querySelector(".wt-header")!.children].flatMap((c) => c.className.split(" ")[0] || [])).toEqual(["space-avatar", "wt-header-name", "wt-header-rule", "tab-strip", "actionbar"]);
    expect(container.querySelector(".wt-machine-chip")).toBeNull();
  });

  it("names the machine of a remote space and offers no Finder there", () => {
    const remote = { ...wt, id: "jimbo/w1" } as Worktree;
    setState({ machines: [{ name: "jimbo", target: "you@jimbo", state: "connected", problem: null, host_name: "jimbo", version: "0.1.0", rtt_ms: 11 }] });
    const { container } = render(<WorktreeHeader worktree={remote} />);
    expect(container.querySelector(".wt-machine-chip")).toHaveTextContent("on jimbo");
    expect(screen.queryByRole("button", { name: "Finder" })).toBeNull();
  });
});

describe("the head model", () => {
  it("folds the actions when the sidebar is hidden or the head is narrow", () => {
    expect(foldsActions(true, null)).toBe(false);
    expect(foldsActions(true, 1200)).toBe(false);
    expect(foldsActions(true, 600)).toBe(true);
    expect(foldsActions(false, 1200)).toBe(true);
  });

  it("says where a machine stands in the chip's tooltip", () => {
    expect(machineTip("jimbo", { state: "connected", rtt_ms: 11 })).toBe("jimbo, connected, 11 ms");
    expect(machineTip("jimbo", { state: "unreachable", rtt_ms: 11 })).toBe("jimbo, unreachable");
    expect(machineTip("jimbo", undefined)).toBe("jimbo");
  });
});
