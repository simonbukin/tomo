import type { Id, LayoutNode, Tab } from "./types";

/** Moves `id` to `position` (clamped), like the daemon's `tab_move`. Unknown ids leave the list unchanged. */
export function reorder(ids: Id[], id: Id, position: number): Id[] {
  if (!ids.includes(id)) return ids;
  const rest = ids.filter((x) => x !== id);
  const at = Math.max(0, Math.min(position, rest.length));
  return [...rest.slice(0, at), id, ...rest.slice(at)];
}

/** Like the daemon: pinned tabs stay before unpinned tabs, so a move never crosses from one group to the other. */
export function reorderTabs(tabs: Tab[], tabId: Id, position: number): Tab[] {
  const byId = new Map(tabs.map((t) => [t.id, t]));
  const moved = reorder(tabs.map((t) => t.id), tabId, position).map((id) => byId.get(id)!);
  return [...moved.filter((t) => t.pinned), ...moved.filter((t) => !t.pinned)].map((t, i) => ({ ...t, position: i }));
}

/** The side of the hovered tab where the dragged tab lands. */
export function insertionSide(activeIndex: number, overIndex: number): "before" | "after" | null {
  if (activeIndex < 0 || overIndex < 0 || activeIndex === overIndex) return null;
  return overIndex > activeIndex ? "after" : "before";
}

export function leafIds(node: LayoutNode): Id[] {
  return node.type === "leaf" ? [node.pane_id] : [...leafIds(node.first), ...leafIds(node.second)];
}

/**
 * The one pane a tab shows. A tab holds one pane; the daemon can still keep an older tree with more leaves, and then
 * the focused leaf wins, or the first one.
 */
export function shownPane(tab: Pick<Tab, "layout" | "active_pane_id">): Id | null {
  const ids = leafIds(tab.layout);
  return tab.active_pane_id && ids.includes(tab.active_pane_id) ? tab.active_pane_id : (ids[0] ?? null);
}
