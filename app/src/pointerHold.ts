import { useEffect, useState, type RefObject } from "react";

/** A pointer that rests longer than this no longer holds the list. */
export const HOLD_IDLE_MS = 8000;

/**
 * After a click outside the list, such as a menu item, or a key anywhere, the list follows the store this long, so the
 * result of the action shows. A click in the list itself, such as opening a space, keeps the hold.
 */
export const ACTION_MS = 1200;

export interface PointerFacts {
  inside: boolean;
  lastMoveMs: number;
  lastActionMs: number;
  nowMs: number;
}

/**
 * Whether the list holds its order, and when to look again. It holds while the pointer moves over it and the person
 * did nothing for `ACTION_MS`: a change that comes from elsewhere then never pushes the row under the pointer.
 */
export function pointerHold(f: PointerFacts): { hold: boolean; recheckMs: number | null } {
  if (!f.inside) return { hold: false, recheckMs: null };
  const idleLeft = f.lastMoveMs + HOLD_IDLE_MS - f.nowMs;
  const actionLeft = f.lastActionMs + ACTION_MS - f.nowMs;
  if (idleLeft <= 0) return { hold: false, recheckMs: null };
  if (actionLeft > 0) return { hold: false, recheckMs: actionLeft };
  return { hold: true, recheckMs: idleLeft };
}

/** True while the list in `ref` must keep its order. See `pointerHold`. */
export function usePointerHold(ref: RefObject<HTMLElement | null>): boolean {
  const [hold, setHold] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const facts = { inside: false, lastMoveMs: 0, lastActionMs: Number.NEGATIVE_INFINITY };
    let timer: number | undefined;
    const update = () => {
      window.clearTimeout(timer);
      const next = pointerHold({ ...facts, nowMs: performance.now() });
      setHold(next.hold);
      if (next.recheckMs !== null) timer = window.setTimeout(update, next.recheckMs + 1);
    };
    const move = () => {
      facts.inside = true;
      facts.lastMoveMs = performance.now();
      update();
    };
    const leave = () => {
      facts.inside = false;
      update();
    };
    const act = (e: Event) => {
      if (e.type !== "keydown" && e.target instanceof Node && el.contains(e.target)) return;
      facts.lastActionMs = performance.now();
      update();
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerenter", move);
    el.addEventListener("pointerleave", leave);
    document.addEventListener("pointerdown", act, true);
    document.addEventListener("pointerup", act, true);
    document.addEventListener("keydown", act, true);
    return () => {
      window.clearTimeout(timer);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerenter", move);
      el.removeEventListener("pointerleave", leave);
      document.removeEventListener("pointerdown", act, true);
      document.removeEventListener("pointerup", act, true);
      document.removeEventListener("keydown", act, true);
    };
  }, [ref]);
  return hold;
}
