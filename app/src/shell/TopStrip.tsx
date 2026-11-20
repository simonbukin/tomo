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

const VIEW_TITLE: Record<string, string> = { home: "Home", settings: "Settings", worktree: "Worktree", start: "New space" };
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
    <IconButton label={side === "left" ? "Toggle sidebar" : "Toggle right panel"} shortcut={shortcut(id)} className={`side-toggle window-toggle window-toggle-${side}`} data-mode={mode} onClick={() => runAction(id, "button")}>
      <Icon className="icon" />
    </IconButton>
  );
}

/**
 * The two panel controls, on the window above the heads: the left one at the open sidebar's right edge, or just after
 * the traffic lights when the sidebar is a rail or closed; the right one in the top right corner while a space shows.
 */
export function WindowToggles({ layout, right }: { layout: ShellLayout; right: boolean }) {
  return (
    <>
      <SidebarToggle side="left" mode={layout.left} />
      {right && <SidebarToggle side="right" mode={layout.right} />}
    </>
  );
}

/** The open sidebar's head row: the room for the traffic lights and the sidebar control, then the Tomo mark. */
export function SidebarHead() {
  const shortcut = useShortcuts();
  return (
    <div className="column-head side-head" data-tauri-drag-region>
      <button type="button" className="top-brand" aria-label="Home" title={shortcut("home") ? `Home · ${shortcut("home")}` : "Home"} onClick={() => runAction("home", "button")}>
        <Mark size={15} />
        <Wordmark height={13} />
      </button>
    </div>
  );
}

/**
 * The center column's head row. A space's head holds who, the tabs and the actions in one row; Home's holds its
 * name and the New menu; another view, its title. The row starts past the traffic lights and the left panel control
 * when the sidebar is not open, and ends before the right control when no right column holds it.
 */
export function CenterHead({ worktree, layout }: { worktree: Worktree | null; layout: ShellLayout }) {
  const view = useStore((s) => s.ui.view);
  return (
    <header className="column-head center-head" data-left={layout.left} data-view={worktree ? "space" : view} data-tauri-drag-region>
      {worktree ? (
        <WorktreeHeader worktree={worktree} sidebarOpen={layout.left !== "closed"} />
      ) : (
        <span className="center-title" data-tauri-drag-region>
          <GlyphText text={viewTitle(view)} dragRegion />
        </span>
      )}
      {!worktree && view === "home" && <NewMenu className="center-new" />}
    </header>
  );
}

/** The open inspector's head row. */
export function InspectorHead() {
  return (
    <div className="column-head inspector-head" data-tauri-drag-region aria-hidden />
  );
}
