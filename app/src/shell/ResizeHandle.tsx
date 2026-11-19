import type { PointerEvent } from "react";
import { setUi } from "../store";
import { SIDEBAR_MIN_WIDTH } from "../uiState";
import { dragPreview, snapPatch, type Side } from "./sidebarMode";

const COLUMN_VAR: Record<Side, string> = { left: "--left-col", right: "--right-col" };

/** The ghost of the mode that a release lands in, drawn over the column while the edge moves. */
function showGhost(ghost: HTMLElement, side: Side, raw: number, still: number): number {
  const preview = dragPreview(side, raw);
  ghost.dataset.mode = preview.mode;
  ghost.hidden = preview.mode === "open";
  ghost.style.setProperty("--ghost-w", `${preview.ghost}px`);
  ghost.style.setProperty("--edge-x", `${Math.max(0, raw)}px`);
  return preview.column ?? still;
}

/**
 * The body boundary of a sidebar. While the edge moves, an open column follows it; past the open range the column
 * holds still (at its minimum when it was open) and a ghost shows the rail or the empty edge it will snap to. The release saves the mode and width.
 */
export function ResizeHandle({ side, width }: { side: Side; width: number }) {
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const handle = e.currentTarget;
    const app = handle.closest<HTMLElement>(".app");
    const start = e.clientX;
    const before = app?.style.getPropertyValue(COLUMN_VAR[side]) ?? "";
    const rawAt = (x: number) => width + (side === "left" ? x - start : start - x);
    const ghost = document.createElement("div");
    ghost.className = "snap-ghost";
    ghost.dataset.side = side;
    ghost.hidden = true;
    ghost.setAttribute("aria-hidden", "true");
    app?.append(ghost);
    const still = width >= SIDEBAR_MIN_WIDTH ? SIDEBAR_MIN_WIDTH : width;
    let raw = width;
    handle.setPointerCapture(e.pointerId);
    document.body.classList.add("resizing-h", "no-anim");
    const move = (ev: globalThis.PointerEvent) => {
      raw = rawAt(ev.clientX);
      app?.style.setProperty(COLUMN_VAR[side], `${showGhost(ghost, side, raw, still)}px`);
    };
    const end = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("lostpointercapture", end);
      ghost.remove();
      document.body.classList.remove("resizing-h");
      if (raw !== width) setUi(snapPatch(side, raw));
      else app?.style.setProperty(COLUMN_VAR[side], before);
      requestAnimationFrame(() => requestAnimationFrame(() => document.body.classList.remove("no-anim")));
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("lostpointercapture", end);
  };
  return <div className={`resize-handle resize-${side}`} role="separator" aria-orientation="vertical" aria-label={side === "left" ? "Resize sidebar" : "Resize inspector"} onPointerDown={onPointerDown} />;
}
