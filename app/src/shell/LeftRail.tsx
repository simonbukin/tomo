import { House } from "lucide-react";
import { Fragment } from "react";
import { openWorktree, sidebarOf } from "../actions";
import { IconButton, Tooltip } from "../components/ui";
import { STATUS_LABEL } from "../glyphs";
import { WorktreeMark } from "../StateMark";
import { worktreeStatus } from "../homeQuery";
import { useShortcuts } from "../shortcuts";
import { WorktreePreview } from "../WorktreePreview";
import { SpaceAvatar } from "../SpaceAvatar";
import { needsYouOf } from "../needsYou";
import { queryContext, setUi, type State, useStore } from "../store";
import type { Worktree } from "../types";

/** The runs of the rail, in sidebar order: the spaces that need you, the pinned spaces, then each machine's. */
const railRuns = (s: State): Worktree[][] => {
  const list = sidebarOf(s);
  return [list.needs, list.pinned, ...list.machines.map((m) => m.spaces)].filter((run) => run.length > 0);
};

/** The minimal left sidebar: Home with the attention count in its name, then one cell per space in sidebar order, a rule between runs. */
export function LeftRail() {
  const view = useStore((s) => s.ui.view);
  const activeId = useStore((s) => (s.ui.view === "worktree" ? s.ui.activeWorktreeId : null));
  const runs = useStore(railRuns);
  const needCount = useStore((s) => needsYouOf(s).length);
  const shortcut = useShortcuts();
  const current = (v: State["ui"]["view"]) => (view === v ? "page" : undefined);
  return (
    <nav className="rail rail-left" aria-label="Sidebar">
      <div className="column-head rail-head" data-tauri-drag-region />
      <IconButton label={needCount ? `Home, ${needCount} need you` : "Home"} shortcut={shortcut("home")} tooltipSide="right" tooltipDelay={0} className="rail-btn" aria-current={current("home")} onClick={() => setUi({ view: "home" })}>
        <House className="icon" />
      </IconButton>
      <div className="rail-sep" />
      <div className="rail-scroll">
        {runs.map((run, i) => (
          <Fragment key={run[0].id}>
            {i > 0 && <div className="rail-sep" />}
            {run.map((w) => <RailWorktree key={w.id} w={w} active={w.id === activeId} />)}
          </Fragment>
        ))}
      </div>
    </nav>
  );
}

function RailWorktree({ w, active }: { w: Worktree; active: boolean }) {
  const status = useStore((s) => worktreeStatus(w, queryContext(s)));
  const label = [w.name, status && STATUS_LABEL[status]].filter(Boolean).join(", ");
  return (
    <Tooltip side="right" delay={0} content={<WorktreePreview w={w} />}>
      <button type="button" className="rail-wt" aria-label={label} aria-current={active ? "page" : undefined} onClick={() => openWorktree(w.id)}>
        <SpaceAvatar w={w} badge={<WorktreeMark w={w} />} />
      </button>
    </Tooltip>
  );
}
