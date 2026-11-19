import { useSyncExternalStore } from "react";

const MINUTE = 60_000;
const CHECK_MS = 5_000;

const listeners = new Set<() => void>();
let timer: number | undefined;

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1) timer = window.setInterval(() => listeners.forEach((l) => l()), CHECK_MS);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) window.clearInterval(timer);
  };
}

const thisMinute = (): number => Math.floor(Date.now() / MINUTE);

/** Renders the component again when the minute turns, so an age such as `4m` stays true. All callers share one timer. */
export function useEveryMinute(): void {
  useSyncExternalStore(subscribe, thisMinute);
}
