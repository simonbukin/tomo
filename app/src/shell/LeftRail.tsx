import { House } from "lucide-react";
import { Fragment, useMemo } from "react";
import { openWorktree, sidebarOf, sidebarPulls, type SidebarInput } from "../actions";
import type { PrFact } from "../homeQuery";
import { cx, HoverCard, IconButton } from "../components/ui";
import { STATUS_LABEL } from "../glyphs";
import { MACHINE_TONE, machineHint, useOffline, useRowLead, useTurnStart } from "../sidebarActions";
import { useEveryMinute } from "../useEveryMinute";
import { rowState } from "../rowModel";
import { useShortcuts } from "../shortcuts";
import { SpaceAvatar } from "../SpaceAvatar";
import { StateGlyph } from "../SpaceRowParts";
import { setUi, type State, useStore } from "../store";
import type { Id, Machine, Worktree } from "../types";
import { WorktreePreview } from "../WorktreePreview";
import { LeftTools } from "./BottomStrip";

/** One run of the rail: the Inbox, the pinned spaces, or the spaces of one machine with the machine's dot above. */
interface RailRun {
  key: string;
  machine: Machine | null;
  spaces: Worktree[];
}

/** The runs of the rail, in sidebar order. A machine run carries its machine, so the rail can show its dot. */
const railRuns = (s: SidebarInput, pulls: Readonly<Record<Id, PrFact>>): RailRun[] => {
  const list = sidebarOf(s, pulls);
  const remote = list.groups.some((g) => g.machine);
  const seen = new Set<Id>();
  const once = (spaces: Worktree[]) => spaces.filter((w) => !seen.has(w.id) && seen.add(w.id));
  return [
    { key: "inbox", machine: null, spaces: once(list.needs) },
    { key: "pinned", machine: null, spaces: once(list.pinned) },
    ...list.groups.map((g) => ({ key: g.key, machine: (remote && g.machine && s.machines.find((x) => x.name === g.machine)) || null, spaces: once(g.spaces) })),
  ].filter((run) => run.spaces.length > 0);
};

/** The store slices that the runs come from. The store keeps a slice's object until it changes, so this compares equal. */
const railInputs = (s: State) => [s.worktrees, s.ui, s.machines, s.repos, s.agents, s.attention] as const;

/** The collapsed left sidebar, 48px wide: Home, then a 22px tile per space in sidebar order, with a rule between runs. */
export function LeftRail() {
  const view = useStore((s) => s.ui.view);
  const activeId = useStore((s) => (s.ui.view === "worktree" ? s.ui.activeWorktreeId : null));
  const [worktrees, ui, machines, repos, agents, attention] = useStore(railInputs);
  const pulls = useStore(sidebarPulls);
  const runs = useMemo(() => railRuns({ worktrees, ui, machines, repos, agents, attention }, pulls), [worktrees, ui, machines, repos, agents, attention, pulls]);
  const shortcut = useShortcuts();
  return (
    <nav className="rail rail-left" aria-label="Sidebar">
      <div className="column-head rail-head" data-tauri-drag-region />
      <IconButton label="Home" shortcut={shortcut("home")} tooltipSide="right" tooltipDelay={0} className="rail-btn" aria-current={view === "home" ? "page" : undefined} onClick={() => setUi({ view: "home" })}>
        <House className="icon" />
      </IconButton>
      <div className="rail-scroll">
        {runs.map((run) => (
          <Fragment key={run.key}>
            <div className="rail-sep" />
            {run.machine && <span className="rail-machine machine-dot" data-tone={MACHINE_TONE[run.machine.state]} role="img" aria-label={`${run.machine.name}, ${machineHint(run.machine)}`} title={`${run.machine.name}, ${machineHint(run.machine)}`} />}
            {run.spaces.map((w) => (
              <RailTile key={w.id} w={w} active={w.id === activeId} />
            ))}
          </Fragment>
        ))}
      </div>
      <div className="rail-foot">
        <LeftTools side="right" />
      </div>
    </nav>
  );
}

/** A space as a tile. Its state is a badge on the tile's corner; an idle space has none. The hover card is the row's. */
function RailTile({ w, active }: { w: Worktree; active: boolean }) {
  const lead = useRowLead(w);
  const offline = useOffline(w);
  const turnStart = useTurnStart(lead);
  useEveryMinute();
  const state = rowState(w, lead, offline, Date.now(), turnStart);
  const quiet = !state.offline && (state.mark === null || state.mark === "idle" || state.mark === "complete");
  const label = [w.name, state.offline ? "machine offline" : state.mark && STATUS_LABEL[state.mark === "archiving" ? "working" : state.mark]].filter(Boolean).join(", ");
  return (
    <HoverCard side="right" content={<WorktreePreview w={w} />}>
      <button type="button" className={cx("rail-wt", offline && "wt-offline")} aria-label={label} aria-current={active ? "page" : undefined} onClick={() => openWorktree(w.id)}>
        <SpaceAvatar w={w} badge={quiet ? undefined : <StateGlyph state={state} />} />
      </button>
    </HoverCard>
  );
}
