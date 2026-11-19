import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("./api", async (original) => ({ ...(await original<typeof import("./api")>()), rpc: vi.fn(async () => null) }));

import { applyFrame } from "./daemonSync";
import { getState, setState } from "./store";
import { aPane, aTab } from "./test-fixtures";
import type { Frame } from "./types";

const frame = (event: string, data: unknown) => ({ event, data }) as unknown as Frame;
const initial = getState();
afterEach(() => setState(initial));

describe("the notes of panes that came back", () => {
  it("records when a pane that came back was first seen, and forgets it once the pane closes", () => {
    applyFrame(frame("pane_changed", { pane: aPane({ id: "p1", origin: "restored" }) }));
    const first = getState().originFirstSeen.p1;
    expect(first).toBeTypeOf("number");
    setState({ originSeen: { p1: true } });
    applyFrame(frame("pane_changed", { pane: aPane({ id: "p1", origin: "restored", title: "zsh 2" }) }));
    expect(getState().originFirstSeen.p1).toBe(first);
    applyFrame(frame("tabs_changed", { worktree_id: "w1", tabs: [aTab({ layout: { type: "leaf", pane_id: "p2" }, active_pane_id: "p2" })] }));
    expect(getState().originFirstSeen).toEqual({});
    expect(getState().originSeen).toEqual({});
  });
});
