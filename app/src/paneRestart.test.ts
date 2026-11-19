import { afterEach, describe, expect, it, vi } from "vitest";
import { aPane, aTab } from "./test-fixtures";

vi.mock("./api", async (importOriginal) => (await import("./test-api")).mockApi(await importOriginal<typeof import("./api")>(), vi.fn(() => Promise.resolve(null))));

const { rpc } = await import("./api");
const { restartAgent, restartShell } = await import("./commands/panes");
const { getState, setState } = await import("./store");

const mocked = rpc as unknown as ReturnType<typeof vi.fn>;
const initial = getState();
const crashed = aPane({ id: "p1", live: false, cwd: "/src/kobe/app" });
const started = { pane: aPane({ id: "p2" }), tab: aTab(), agent: null };

const deferred = () => {
  let resolve: (v: unknown) => void = () => {};
  const promise = new Promise((r) => (resolve = r));
  return { promise, resolve };
};

afterEach(() => {
  mocked.mockReset();
  mocked.mockImplementation(() => Promise.resolve(null));
  setState(initial);
});

describe("starting a pane again in its place", () => {
  it("starts one agent for a double click, in the folder of the old pane", async () => {
    const spawn = deferred();
    mocked.mockImplementation((method: string) => (method === "agent_spawn" ? spawn.promise : Promise.resolve(null)));
    setState({ panes: { p1: crashed } });
    restartAgent("p1", "claude", "s1");
    restartAgent("p1", "claude", "s1");
    expect(getState().replacing).toEqual({ p1: true });
    spawn.resolve(started);
    await vi.waitFor(() => expect(getState().replacing).toEqual({}));
    const spawns = mocked.mock.calls.filter(([m]) => m === "agent_spawn");
    expect(spawns).toHaveLength(1);
    expect(spawns[0][1]).toMatchObject({ kind: "claude", resume: "s1", cwd: "/src/kobe/app", tab_id: "t1" });
    expect(mocked).toHaveBeenCalledWith("pane_close", { pane_id: "p1", force: true });
  });

  it("lets a new start through once a failed one has ended", async () => {
    mocked.mockImplementation((method: string) => (method === "pane_create" ? Promise.reject(new Error("no shell")) : Promise.resolve(null)));
    setState({ panes: { p1: crashed } });
    restartShell("p1");
    await vi.waitFor(() => expect(getState().replacing).toEqual({}));
    restartShell("p1");
    await vi.waitFor(() => expect(getState().replacing).toEqual({}));
    expect(mocked.mock.calls.filter(([m]) => m === "pane_create")).toHaveLength(2);
  });
});
