import { PanelLeft, PanelLeftDashed, PanelLeftOpen, PanelRight, PanelRightDashed, PanelRightOpen, type LucideIcon } from "lucide-react";
import { runAction } from "../actions";
import { addonViews } from "../addons";
import { Mark, Wordmark } from "../Brand";
import { IconButton } from "../components/ui";
import { useShortcuts } from "../shortcuts";
import { GlyphText } from "../GlyphText";
import { useStore } from "../store";
import type { SidebarMode, Worktree } from "../types";
import { WorktreeHeader } from "../WorktreeHeader";
import { NewMenu } from "./NewMenu";
import type { ShellLayout, Side } from "./sidebarMode";

const VIEW_TITLE: Record<string, string> = { home: "Home", settings: "Settings", worktree: "Worktree" };
const viewTitle = (view: string) => VIEW_TITLE[view] ?? addonViews().find((v) => v.id === view)?.title ?? "Home";

const TOGGLE_ICON: Record<Side, Record<SidebarMode, LucideIcon>> = {
  left: { open: PanelLeft, minimal: PanelLeftDashed, closed: PanelLeftOpen },
  right: { open: PanelRight, minimal: PanelRightDashed, closed: PanelRightOpen },
};

export function SidebarToggle({ side, mode }: { side: Side; mode: SidebarMode }) {
  const shortcut = useShortcuts();
  const id = side === "left" ? "toggle_left_sidebar" : "toggle_right_sidebar";
  const Icon = TOGGLE_ICON[side][mode];
  return (
    <IconButton label={side === "left" ? "Toggle sidebar" : "Toggle right panel"} shortcut={shortcut(id)} className="side-toggle" data-mode={mode} onClick={() => runAction(id, "button")}>
      <Icon className="icon" />
    </IconButton>
  );
}

/** The open sidebar's head row: the traffic-light space, the Tomo mark, and the sidebar control. */
export function SidebarHead() {
  const shortcut = useShortcuts();
  return (
    <div className="column-head side-head" data-tauri-drag-region>
      <button type="button" className="top-brand" aria-label="Home" title={shortcut("home") ? `Home · ${shortcut("home")}` : "Home"} onClick={() => runAction("home", "button")}>
        <Mark size={15} />
        <Wordmark height={13} />
      </button>
      <SidebarToggle side="left" mode="open" />
    </div>
  );
}

/**
 * The center column's head row. A space's head holds who, the tabs and the actions in one row; Home's holds its
 * name and the New menu; another view, its title. When the sidebar is a rail or closed, the row starts past the
 * traffic lights and carries the sidebar control.
 */
export function CenterHead({ worktree, layout }: { worktree: Worktree | null; layout: ShellLayout }) {
  const view = useStore((s) => s.ui.view);
  return (
    <header className="column-head center-head" data-left={layout.left} data-view={worktree ? "space" : view} data-tauri-drag-region>
      {layout.left !== "open" && <SidebarToggle side="left" mode={layout.left} />}
      {worktree ? (
        <WorktreeHeader worktree={worktree} sidebarOpen={layout.left === "open"} />
      ) : (
        <span className="center-title" data-tauri-drag-region>
          <GlyphText text={viewTitle(view)} dragRegion />
        </span>
      )}
      {!worktree && view === "home" && <NewMenu className="center-new" />}
      {worktree && <SidebarToggle side="right" mode={layout.right} />}
    </header>
  );
}

/** The open inspector's head row. */
export function InspectorHead() {
  return (
    <div className="column-head inspector-head" data-tauri-drag-region>
      <span className="inspector-title mono" data-tauri-drag-region>inspector</span>
      <SidebarToggle side="right" mode="open" />
    </div>
  );
}
