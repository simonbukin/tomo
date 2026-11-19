import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect } from "react";
import { needsYouOf } from "./needsYou";
import { useStore } from "./store";

/** The number on the dock icon. When no space needs you, undefined removes the badge. */
export const badgeCount = (spaces: number): number | undefined => (spaces > 0 ? spaces : undefined);

function setBadge(count: number | undefined): void {
  try {
    getCurrentWindow().setBadgeCount(count).catch(() => {});
  } catch {}
}

/** Keeps the dock badge at the number of spaces that need you, unless `notifications.dock_badge` is off. */
export function useDockBadge(): void {
  const count = useStore((s) => needsYouOf(s).length);
  const shown = useStore((s) => s.config?.notifications.dock_badge ?? true);
  useEffect(() => setBadge(shown ? badgeCount(count) : undefined), [count, shown]);
}
