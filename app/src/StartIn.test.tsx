import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Repo, Worktree } from "./types";

const actions = vi.hoisted(() => ({ openWorktree: vi.fn(() => Promise.resolve()), spawnAgent: vi.fn(() => Promise.resolve()) }));
const openers = vi.hoisted(() => ({ newSpace: vi.fn(() => Promise.resolve()) }));
vi.mock("./actions", async (importOriginal) => ({ ...(await importOriginal<typeof import("./actions")>()), ...actions }));
vi.mock("./spaceOpeners", async (importOriginal) => ({ ...(await importOriginal<typeof import("./spaceOpeners")>()), ...openers }));
vi.mock("./api", async (importOriginal) => ({ ...(await importOriginal<typeof import("./api")>()), rpcParsed: vi.fn(() => Promise.resolve([])) }));

const { StartIn } = await import("./StartIn");
const { getState, setState } = await import("./store");

const repo = { id: "tomo", name: "tomo", path: "/src/tomo", exists: true, remote_url: null } as unknown as Repo;
const space = (id: string, name: string, tabs: number, last: number) =>
  ({ id, name, repo_id: "tomo", kind: "worktree", path: `/src/${id}`, branch: `you/${id}`, exists: true, archived_at_ms: null, last_active_ms: last, tab_count: tabs, metadata: { tags: [], display_name: null } }) as unknown as Worktree;

const initial = getState();
beforeEach(() => {
  vi.clearAllMocks();
  setState({ ...initial, repos: [repo], worktrees: [space("kume", "Kumejima", 0, 20), space("higa", "Higashiura", 2, 30)], ui: { ...initial.ui, startWith: "claude" }, startAt: undefined });
});
afterEach(cleanup);

const field = () => screen.getByRole("textbox");

describe("start in", () => {
  it("starts the Start with agent in a closed place, and only shows a place that is open", async () => {
    const user = userEvent.setup();
    render(<StartIn />);
    await user.type(field(), "kume{Enter}");
    expect(actions.spawnAgent).toHaveBeenCalledWith("claude", "kume");
    await user.clear(field());
    await user.type(field(), "higa{Enter}");
    expect(actions.openWorktree).toHaveBeenCalledWith("higa");
  });

  it("changes Start with on Tab and remembers it", async () => {
    const user = userEvent.setup();
    render(<StartIn />);
    await user.click(field());
    await user.keyboard("{Tab}");
    expect(getState().ui.startWith).toBe("codex");
    expect(screen.getByRole("radio", { name: /Codex/ })).toHaveAttribute("aria-checked", "true");
  });

  it("turns a repo row into a branch name field, and Esc goes back to the list, then to a plain space", async () => {
    const user = userEvent.setup();
    render(<StartIn />);
    await user.click(screen.getByText("New branch in tomo"));
    expect(screen.getByLabelText("Branch name")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.getByLabelText("Start in")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(openers.newSpace).toHaveBeenCalledOnce();
  });

  it("opens at a repo's branch name when asked to", () => {
    setState({ startAt: { repoId: "tomo" } });
    render(<StartIn />);
    expect(screen.getByLabelText("Branch name")).toBeInTheDocument();
    expect(getState().startAt).toBeUndefined();
  });
});
