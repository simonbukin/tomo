import { useLayoutEffect, useRef, type ReactNode } from "react";
import { iconOf, useIconSet } from "./iconSet";
import { motionReduced } from "./motion/sandLayer";
import { useStore } from "./store";
import { avatarHue, avatarLetter } from "./spaces";
import type { Worktree } from "./types";

type AvatarSpace = Pick<Worktree, "id" | "name"> & { readonly metadata?: { readonly icon?: string | null } };

const SWAP = { duration: 220, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" };

/**
 * A space's avatar: its icon when it has one, else its letter. `badge` sits on its corner: the state of the space's
 * lead agent. A new icon pops in; the set that loads at start does not count as a change. A ring turns around it while
 * the daemon works out a new name for the space.
 */
export function SpaceAvatar({ w, badge }: { w: AvatarSpace; badge?: ReactNode }) {
  const name = w.metadata?.icon ?? null;
  const Icon = iconOf(useIconSet(), name);
  const naming = useStore((s) => !!s.naming[w.id]);
  const tile = useRef<HTMLSpanElement>(null);
  const shown = useRef(name);
  useLayoutEffect(() => {
    if (shown.current === name) return;
    shown.current = name;
    if (!motionReduced()) tile.current?.firstElementChild?.animate([{ transform: "scale(0.4) rotate(-20deg)", opacity: 0 }, { transform: "none", opacity: 1 }], SWAP);
  }, [name]);
  return (
    <span className="space-avatar" ref={tile} data-hue={avatarHue(w.id)} data-icon={Icon ? "" : undefined} data-naming={naming || undefined} aria-hidden={badge ? undefined : true}>
      {Icon ? <Icon className="space-avatar-icon" aria-hidden /> : <span className="space-avatar-letter">{avatarLetter(w.name)}</span>}
      {badge && <span className="space-avatar-badge">{badge}</span>}
    </span>
  );
}
