import { describe, expect, it } from "vitest";
import { ACTION_MS, HOLD_IDLE_MS, pointerHold } from "./pointerHold";

const at = (over: Partial<Parameters<typeof pointerHold>[0]>) => pointerHold({ inside: true, lastMoveMs: 1000, lastActionMs: Number.NEGATIVE_INFINITY, nowMs: 1000, ...over });

describe("the pointer holds the sidebar order", () => {
  it("holds while the pointer moves over the list, and looks again when the pointer would count as resting", () => {
    expect(at({})).toEqual({ hold: true, recheckMs: HOLD_IDLE_MS });
  });

  it("does not hold when the pointer is outside or rests too long", () => {
    expect(at({ inside: false })).toEqual({ hold: false, recheckMs: null });
    expect(at({ nowMs: 1000 + HOLD_IDLE_MS })).toEqual({ hold: false, recheckMs: null });
  });

  it("lets the list follow a click or a key for a short time, then holds again", () => {
    expect(at({ lastActionMs: 900 })).toEqual({ hold: false, recheckMs: ACTION_MS - 100 });
    expect(at({ lastActionMs: 1000 - ACTION_MS }).hold).toBe(true);
  });
});
