import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { everyWhileVisible } from "./everyWhileVisible";

let hidden = false;

const show = (shown: boolean) => {
  hidden = !shown;
  document.dispatchEvent(new Event("visibilitychange"));
};

beforeEach(() => {
  hidden = false;
  vi.useFakeTimers();
  vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("a poll that runs only while the window shows", () => {
  it("loads now and then on every tick", () => {
    const load = vi.fn();
    const stop = everyWhileVisible(load, 1000);
    expect(load).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(3000);
    expect(load).toHaveBeenCalledTimes(4);
    stop();
  });

  it("asks for nothing while hidden, and loads the moment the window shows", () => {
    const load = vi.fn();
    const stop = everyWhileVisible(load, 1000);
    show(false);
    vi.advanceTimersByTime(10_000);
    expect(load).toHaveBeenCalledTimes(1);
    show(true);
    expect(load).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(1000);
    expect(load).toHaveBeenCalledTimes(3);
    stop();
  });

  it("starts no timer in a hidden window, and stops for good", () => {
    hidden = true;
    const load = vi.fn();
    const stop = everyWhileVisible(load, 1000);
    vi.advanceTimersByTime(5000);
    expect(load).toHaveBeenCalledTimes(1);
    stop();
    show(true);
    vi.advanceTimersByTime(5000);
    expect(load).toHaveBeenCalledTimes(1);
  });
});
