import { builtins } from "./addons";
import type { State } from "./store";

export function keyBindings(s: State): Record<string, string> {
  const bound = builtins.flatMap((a) => a.shortcuts?.(s) ?? []).map((c) => [c.id, c.binding]);
  return { ...(s.config?.keybindings ?? {}), ...Object.fromEntries(bound) };
}
