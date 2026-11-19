import { useSortable, type SortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { createContext } from "react";
import { insertionSide } from "./layoutModel";
import type { Id } from "./types";

export type DragData = { kind: "tab"; tabId: Id };

export const dragData = (d: { data: { current?: unknown } } | null | undefined) => d?.data.current as DragData | undefined;

/** Tabs keep their place while one is dragged; the insertion line shows where it lands. */
export const keepInPlace: SortingStrategy = () => null;

export function useTabSortable(tabId: Id, disabled = false) {
  const s = useSortable({ id: tabId, data: { kind: "tab", tabId } satisfies DragData, disabled });
  const side = s.isOver && dragData(s.active)?.kind === "tab" ? insertionSide(s.activeIndex, s.index) : null;
  return {
    ref: s.setNodeRef,
    props: { ...s.attributes, ...s.listeners },
    style: { transform: CSS.Translate.toString(s.transform), transition: s.transition },
    className: [s.isDragging && "tab-dragging", side && `tab-drop-${side}`].filter(Boolean).join(" "),
    busy: !!s.active,
  };
}

/** True inside a tab layout that stays mounted but hidden: its pane takes no keys. */
export const LayoutHidden = createContext(false);
