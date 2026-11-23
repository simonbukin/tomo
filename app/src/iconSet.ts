import type { LucideIcon } from "lucide-react";
import { useSyncExternalStore } from "react";
import { iconKey, iconName } from "./spaceIcon";

/** Each icon under its `iconKey`. */
export type IconSet = ReadonlyMap<string, LucideIcon>;

/**
 * Every Lucide icon, in a chunk of its own that starts to load with the app. The window paints before it lands, so
 * an avatar shows its letter until then. That happens behind the boot mark.
 */
const loaded: { set: IconSet | null; names: readonly string[] } = { set: null, names: [] };
const listeners = new Set<() => void>();

void import("./iconSetData").then(({ icons }) => {
  loaded.set = new Map(Object.entries(icons).map(([key, icon]) => [iconKey(key), icon]));
  loaded.names = Object.keys(icons).map(iconName);
  listeners.forEach((l) => l());
});

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export const useIconSet = (): IconSet | null => useSyncExternalStore(subscribe, () => loaded.set);

/** Every icon name in kebab case, once the set is in. */
export const useIconNames = (): readonly string[] => useSyncExternalStore(subscribe, () => loaded.names);

export const iconOf = (set: IconSet | null, name: string | null | undefined): LucideIcon | null => (set && name ? (set.get(iconKey(name)) ?? null) : null);
