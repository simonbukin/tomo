import { useDraggable } from "@dnd-kit/core";
import { useSortable, type SortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { createContext, useContext } from "react";
import type { DropPlace } from "./generated";
import { insertionSide } from "./layoutModel";
import type { Id } from "./types";

export type DragData = { kind: "tab"; tabId: Id } | { kind: "pane"; paneId: Id; tabId: Id; title: string };

export type DropData = { kind: "tab"; tabId: Id } | { kind: "pane-drop"; paneId: Id } | { kind: "new-tab" };

export type Hover = { dragId: Id; paneId: Id; place: DropPlace } | null;

export const HoverContext = createContext<Hover>(null);

export const dragData = (d: { data: { current?: unknown } } | null | undefined) => d?.data.current as DragData | undefined;

export const dropData = (d: { data: { current?: unknown } } | null | undefined) => d?.data.current as DropData | undefined;

/** Tabs keep their place while one is dragged; the insertion line shows where it lands. */
export const keepInPlace: SortingStrategy = () => null;

export function useTabSortable(tabId: Id, disabled = false) {
  const s = useSortable({ id: tabId, data: { kind: "tab", tabId } satisfies DragData, disabled });
  const kind = dragData(s.active)?.kind;
  const side = s.isOver && kind === "tab" ? insertionSide(s.activeIndex, s.index) : null;
  return {
    ref: s.setNodeRef,
    props: { ...s.attributes, ...s.listeners },
    style: { transform: CSS.Translate.toString(s.transform), transition: s.transition },
    className: [s.isDragging && "tab-dragging", side && `tab-drop-${side}`, s.isOver && kind === "pane" && "tab-pane-over"].filter(Boolean).join(" "),
    busy: !!s.active,
  };
}

/** True inside a tab layout that stays mounted but hidden: its panes take no drags and no drops. */
export const LayoutHidden = createContext(false);

/** Spread on the pane chrome that starts a pane drag. Never on the terminal body: text selection must keep working. */
export function usePaneDrag(paneId: Id, tabId: Id, title: string, enabled = true) {
  const hidden = useContext(LayoutHidden);
  const d = useDraggable({ id: `pane-drag:${paneId}`, disabled: !enabled || hidden, data: { kind: "pane", paneId, tabId, title } satisfies DragData });
  return { ref: d.setNodeRef, props: { ...d.attributes, ...d.listeners } };
}

/** The pane under the pointer and the region it shows, or `null` while no pane drags. */
export const usePaneDropHover = () => useContext(HoverContext);
