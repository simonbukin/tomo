import type { Toast, ToastAction } from "../store";

/** The dock shows the three newest toasts; the older ones wait behind "N more". */
export const TOASTS_SHOWN = 3;

export interface ToastStack {
  readonly shown: readonly Toast[];
  readonly more: number;
}

/** Oldest first, so the newest sits at the bottom. `open` shows them all. */
export function toastStack(toasts: readonly Toast[], open: boolean, limit = TOASTS_SHOWN): ToastStack {
  const shown = open ? toasts : toasts.slice(-limit);
  return { shown, more: toasts.length - shown.length };
}

/** At most two actions; the last one is the fix and sits on the right. */
export const toastActions = (actions: readonly ToastAction[] | undefined): { readonly action: ToastAction; readonly fix: boolean }[] =>
  (actions ?? []).slice(0, 2).map((action, i, list) => ({ action, fix: i === list.length - 1 }));
