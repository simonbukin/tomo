import type { SidebarMode, UiState } from "../types";
import { SIDEBAR_MAX_WIDTH, SIDEBAR_MIN_WIDTH } from "../uiState";

export type Side = "left" | "right";

/** The width of each rail: the left one holds 22px space tiles with 13px of air on each side. */
export const RAIL_WIDTH: Record<Side, number> = { left: 48, right: 28 };
export const MIDDLE_MIN_WIDTH = 400;
export const SNAP_CLOSED_BELOW = 14;
export const SNAP_MINIMAL_BELOW = SIDEBAR_MIN_WIDTH / 2;

const NEXT: Record<SidebarMode, SidebarMode> = { open: "minimal", minimal: "closed", closed: "open" };

export const cycleSidebar = (mode: SidebarMode): SidebarMode => NEXT[mode];

export const columnWidth = (side: Side, mode: SidebarMode, openWidth: number): number => (mode === "open" ? openWidth : mode === "minimal" ? RAIL_WIDTH[side] : 0);

export interface Snap {
  mode: SidebarMode;
  width: number | null;
}

/** Where a dragged boundary lands. `width` is set only for open, so minimal and closed keep the saved open width. */
export function snapSidebar(raw: number): Snap {
  if (!Number.isFinite(raw) || raw < SNAP_CLOSED_BELOW) return { mode: "closed", width: null };
  if (raw < SNAP_MINIMAL_BELOW) return { mode: "minimal", width: null };
  return { mode: "open", width: Math.round(Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, raw))) };
}

export function snapPatch(side: Side, raw: number): Partial<UiState> {
  const { mode, width } = snapSidebar(raw);
  if (side === "left") return width === null ? { leftMode: mode } : { leftMode: mode, leftWidth: width };
  return width === null ? { rightMode: mode } : { rightMode: mode, rightWidth: width };
}

export interface ShellLayout {
  left: SidebarMode;
  right: SidebarMode;
  leftCol: number;
  rightCol: number;
}

const collapseSteps = (mode: SidebarMode): SidebarMode[] => (["open", "minimal", "closed"] as const).slice(["open", "minimal", "closed"].indexOf(mode));

/**
 * The modes the window can hold. When the middle would drop under MIDDLE_MIN_WIDTH, the right sidebar
 * collapses first, then the left. The saved preference in UiState stays as it is.
 */
export function shellLayout(ui: Pick<UiState, "leftMode" | "rightMode" | "leftWidth" | "rightWidth">, windowWidth: number, rightAvailable: boolean): ShellLayout {
  const right = rightAvailable ? ui.rightMode : "closed";
  const candidates: [SidebarMode, SidebarMode][] = [
    ...collapseSteps(right).map((r): [SidebarMode, SidebarMode] => [ui.leftMode, r]),
    ...collapseSteps(ui.leftMode).slice(1).map((l): [SidebarMode, SidebarMode] => [l, "closed"]),
  ];
  const layout = ([l, r]: [SidebarMode, SidebarMode]): ShellLayout => ({ left: l, right: r, leftCol: columnWidth("left", l, ui.leftWidth), rightCol: columnWidth("right", r, ui.rightWidth) });
  const fits = (s: ShellLayout) => windowWidth - s.leftCol - s.rightCol >= MIDDLE_MIN_WIDTH;
  const layouts = candidates.map(layout);
  return layouts.find(fits) ?? layouts[layouts.length - 1];
}

/**
 * What a drag of the edge shows before the release. In the open range the column follows the edge (`column`). Past
 * it the column holds still (`column` null) and a ghost as wide as the rail, or as nothing, shows where it snaps.
 */
export function dragPreview(side: Side, raw: number): { mode: SidebarMode; column: number | null; ghost: number } {
  const snap = snapSidebar(raw);
  return { mode: snap.mode, column: snap.width, ghost: columnWidth(side, snap.mode, snap.width ?? 0) };
}
