import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { setState } from "../store";
import type { DaemonLine } from "./daemonHealth";
import { useDaemonLine } from "./useDaemonHealth";

describe("useDaemonLine", () => {
  it("goes from lost straight to back, with no empty render between", () => {
    setState({ daemonHealth: "disconnected" });
    const seen: DaemonLine[] = [];
    renderHook(() => {
      const line = useDaemonLine();
      seen.push(line);
      return line;
    });
    act(() => setState({ daemonHealth: "healthy" }));
    expect(seen.map((l) => l?.kind ?? null)).not.toContain(null);
    expect(seen.at(-1)).toEqual({ kind: "back" });
  });
});
