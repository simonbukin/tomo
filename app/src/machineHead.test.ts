import { describe, expect, it } from "vitest";
import { latencyMark, machineTitle } from "./MachineHead";
import type { Machine } from "./types";

const machine = (over: Partial<Machine>): Machine => ({ name: "studio", target: "me@studio", state: "connected", problem: null, host_name: null, version: null, ...over });

describe("latencyMark", () => {
  it("shows nothing for a fast line, a line without a figure, or a line that is down", () => {
    expect(latencyMark(machine({ rtt_ms: 30 }))).toBeNull();
    expect(latencyMark(machine({}))).toBeNull();
    expect(latencyMark(machine({ state: "unreachable", rtt_ms: 400 }))).toBeNull();
  });

  it("shows a slow line, and marks a very slow one", () => {
    expect(latencyMark(machine({ rtt_ms: 31 }))).toEqual({ text: "31 ms", slow: false });
    expect(latencyMark(machine({ rtt_ms: 150 }))?.slow).toBe(false);
    expect(latencyMark(machine({ rtt_ms: 151 }))?.slow).toBe(true);
  });

  it("puts the round trip in the title of a connected machine", () => {
    expect(machineTitle(machine({ rtt_ms: 4 }))).toContain("round trip 4 ms");
    expect(machineTitle(machine({ state: "unreachable", rtt_ms: 4 }))).not.toContain("round trip");
  });
});
