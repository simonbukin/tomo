import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { restrictToHorizontalAxis } from "@dnd-kit/modifiers";
import { sortableKeyboardCoordinates } from "@dnd-kit/sortable";
import type { ReactNode } from "react";
import { moveTab } from "./commands/panes";
import { dragData } from "./layoutDrag";
import type { Id } from "./types";

export interface LayoutDndProps {
  children: ReactNode;
  onTabMove?: (tabId: Id, position: number) => void;
}

/** The drag context of the tab bar: a tab drags along the bar and drops between two tabs. */
export function LayoutDnd({ children, onTabMove = moveTab }: LayoutDndProps) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const onDragEnd = (e: DragEndEvent) => {
    const from = dragData(e.active);
    const to = dragData(e.over);
    if (from?.kind !== "tab" || to?.kind !== "tab" || from.tabId === to.tabId) return;
    const index = (e.over?.data.current as { sortable?: { index: number } } | undefined)?.sortable?.index;
    if (index !== undefined) onTabMove(from.tabId, index);
  };
  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} modifiers={[restrictToHorizontalAxis]} onDragEnd={onDragEnd}>
      {children}
    </DndContext>
  );
}
