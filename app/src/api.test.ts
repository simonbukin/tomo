import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(() => Promise.resolve(() => {})) }));

const { invoke } = await import("@tauri-apps/api/core");
const { RpcFailure, rpcParsed } = await import("./api");
const { processInfoSchema, gitSummarySchema } = await import("./schemas");

const reply = (value: unknown) => vi.mocked(invoke).mockResolvedValue(value);

const process = { pid: 4, ppid: null, name: "node", cmd: "node x", cwd: null, cpu_percent: 1.5, rss_bytes: 10, start_time_s: 0, worktree_id: null, pane_id: null, ownership: "owned", depth: 0 };

describe("rpcParsed", () => {
  it("returns the reply when it matches the shape the daemon promises", async () => {
    reply([process]);
    await expect(rpcParsed("ps", z.array(processInfoSchema))).resolves.toEqual([process]);
  });

  it("refuses a reply of the wrong kind instead of handing it to a caller", async () => {
    reply({ not: "a list" });
    await expect(rpcParsed("ps", z.array(processInfoSchema))).rejects.toBeInstanceOf(RpcFailure);
    reply(null);
    await expect(rpcParsed("ps", z.array(processInfoSchema))).rejects.toMatchObject({ code: "malformed" });
  });

  it("names the field that did not match, so the drift is findable", async () => {
    reply([{ ...process, rss_bytes: "10" }]);
    await expect(rpcParsed("ps", z.array(processInfoSchema))).rejects.toThrow(/ps replied with an unexpected shape at 0\.rss_bytes/);
  });

  it("refuses a reply that is missing a field the type requires", async () => {
    const { dirty: _dirty, ...withoutDirty } = { branch: "main", head: "abc", detached: false, dirty: true, files_changed: 0, untracked: 0, conflicts: 0, insertions: 0, deletions: 0, ahead: null, behind: null, upstream: null };
    reply(withoutDirty);
    await expect(rpcParsed("git_summary", gitSummarySchema)).rejects.toMatchObject({ code: "malformed" });
  });
});

describe("the event pump", () => {
  it("hands each frame of a batch on, pane output as bytes to the pane and the rest to the frame sinks", async () => {
    const { listen } = await import("@tauri-apps/api/event");
    const { onFrame, onPaneOutput, startEventPump } = await import("./api");
    vi.mocked(invoke).mockResolvedValue(false);
    await startEventPump();
    const handler = vi.mocked(listen).mock.calls.find(([name]) => name === "daemon-events")![1] as (e: { payload: string }) => void;
    const frames: unknown[] = [];
    const bytes: Uint8Array[] = [];
    const offFrame = onFrame((f) => frames.push(f));
    const offPane = onPaneOutput("p1", (b) => bytes.push(b));
    handler({ payload: JSON.stringify([{ seq: 1, event: "pane_output", data: { pane_id: "p1", data_base64: btoa("hi") } }, { seq: 2, event: "tabs_changed", data: {} }, { seq: 3, event: "pane_output", data: { pane_id: "p1", data_base64: btoa("!") } }]) });
    expect(bytes.map((b) => new TextDecoder().decode(b))).toEqual(["hi", "!"]);
    expect(frames).toEqual([{ seq: 2, event: "tabs_changed", data: {} }]);
    handler({ payload: "not json" });
    expect(frames).toHaveLength(1);
    offFrame();
    offPane();
  });
});
