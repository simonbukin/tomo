import type { ReactNode } from "react";
import { iconOf, useIconSet } from "./iconSet";
import { avatarHue, avatarLetter } from "./spaces";
import type { Worktree } from "./types";

type AvatarSpace = Pick<Worktree, "id" | "name"> & { readonly metadata?: { readonly icon?: string | null } };

/** A space's avatar: its icon when it has one, else its letter. `badge` sits on its corner: the state of the space's lead agent. */
export function SpaceAvatar({ w, badge }: { w: AvatarSpace; badge?: ReactNode }) {
  const Icon = iconOf(useIconSet(), w.metadata?.icon);
  return (
    <span className="space-avatar" data-hue={avatarHue(w.id)} data-icon={Icon ? "" : undefined} aria-hidden={badge ? undefined : true}>
      {Icon ? <Icon className="space-avatar-icon" aria-hidden /> : <span className="space-avatar-letter">{avatarLetter(w.name)}</span>}
      {badge && <span className="space-avatar-badge">{badge}</span>}
    </span>
  );
}
