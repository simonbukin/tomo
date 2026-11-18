import { afterEach, describe, expect, it, vi } from "vitest";
import { loadMeta, RETRY_MS } from "./runtime";

class SilentWorker {
  static started = 0;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onerror: ((e: { message: string }) => void) | null = null;
  constructor() {
    SilentWorker.started += 1;
  }
  postMessage() {}
  terminate() {}
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("a mod that runs over its time", () => {
  it("is stopped, refuses calls for a while, then starts again", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("Worker", SilentWorker);
    vi.stubGlobal("URL", { createObjectURL: () => "blob:x", revokeObjectURL: () => {} });
    const first = loadMeta("slow", "export default {}");
    await vi.advanceTimersByTimeAsync(2000);
    expect(await first).toMatchObject({ ok: false, error: expect.stringContaining("tries again") });
    expect(await loadMeta("slow", "export default {}")).toMatchObject({ ok: false });
    expect(SilentWorker.started).toBe(1);
    vi.setSystemTime(Date.now() + RETRY_MS);
    void loadMeta("slow", "export default {}");
    expect(SilentWorker.started).toBe(2);
  });
});
