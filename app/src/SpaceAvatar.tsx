import type { ReactNode } from "react";
import { avatarHue, avatarLetter } from "./spaces";
import type { Worktree } from "./types";

/** A space's letter avatar. `badge` sits on its corner: the state of the space's lead agent. */
export function SpaceAvatar({ w, badge }: { w: Pick<Worktree, "id" | "name">; badge?: ReactNode }) {
  return (
    <span className="space-avatar" data-hue={avatarHue(w.id)} aria-hidden={badge ? undefined : true}>
      <span className="space-avatar-letter">{avatarLetter(w.name)}</span>
      {badge && <span className="space-avatar-badge">{badge}</span>}
    </span>
  );
}
