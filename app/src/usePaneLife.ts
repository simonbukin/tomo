import { useEffect, useState } from "react";
import { appUrl } from "./addons";
import { checkpointFor, paneLife, paneLook, type PaneLife, type PaneLook } from "./paneBarModel";
import { machineOf } from "./spaces";
import { useStore } from "./store";
import type { Id } from "./types";

/** The first time `on` held, or `null` while it does not. */
function useSince(on: boolean): number | null {
  const [since, setSince] = useState<number | null>(on ? Date.now() : null);
  useEffect(() => setSince((at) => (on ? (at ?? Date.now()) : null)), [on]);
  return on ? (since ?? Date.now()) : null;
}

/** Everything the pane's bar and look need, from the store. */
export function usePaneLife(paneId: Id, onScreen: boolean): { life: PaneLife | null; look: PaneLook; wakingSince: number | null } {
  const pane = useStore((s) => s.panes[paneId]);
  const agent = useStore((s) => s.agents[paneId] ?? s.panes[paneId]?.agent ?? null);
  const machineName = machineOf(paneId);
  const machine = useStore((s) => (machineName ? (s.machines.find((m) => m.name === machineName)?.state ?? "removed") : null));
  const checkpoint = useStore((s) => (pane ? checkpointFor(s.attention, paneId, pane.worktree_id, onScreen) : null));
  const fallbackUrl = useStore((s) => (pane && checkpoint && !checkpoint.url ? appUrl(s, pane.worktree_id) : null));
  const originSeen = useStore((s) => !!s.originSeen[paneId]);
  const daemonLost = useStore((s) => s.loaded && !s.connected);
  const goneSince = useSince(!!pane && !pane.live);
  const wakingSince = useSince(agent?.sleep === "waking");
  const life = pane
    ? paneLife({
        pane,
        agent,
        machine: machineName && machine ? { name: machineName, state: machine } : null,
        checkpoint: checkpoint && { id: checkpoint.id, message: checkpoint.message, created_at_ms: checkpoint.created_at_ms, url: checkpoint.url ?? fallbackUrl },
        originSeen,
        goneSince,
        daemonLost,
      })
    : null;
  return { life, look: paneLook(life, daemonLost), wakingSince };
}
