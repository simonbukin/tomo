import { effectiveState } from "./glyphs";
import type { AgentPresence, Id } from "./types";

/**
 * When the current turn of each working agent started, by pane id. The daemon moves `updated_at_ms` on every report,
 * so a turn keeps the time of the first working report after a state that was not working. An agent that is not
 * working has no entry.
 */
export const turnStarts = (before: Readonly<Record<Id, number>>, agents: Readonly<Record<Id, AgentPresence>>): Record<Id, number> =>
  Object.fromEntries(
    Object.values(agents)
      .filter((a) => !a.sleep && effectiveState(a) === "working")
      .map((a) => [a.pane_id, before[a.pane_id] ?? a.updated_at_ms]),
  );
