import type { MenuAnchor, MenuItem } from "./components/ui";
import { privateNames, trackedMenu, track } from "./insights";
import { getState, setState } from "./store";

let nonce = 0;

/** Opens a context menu at the pointer. Items are built by the caller at open time. `name` is the menu in insights. */
export function openMenu(e: { preventDefault: () => void; stopPropagation: () => void; clientX: number; clientY: number }, items: MenuItem[], name: string): void {
  e.preventDefault();
  e.stopPropagation();
  show({ x: e.clientX, y: e.clientY }, items, name);
}

/** Opens a menu below an element, like a dropdown without its own trigger. */
export function openMenuAt(el: Element, items: MenuItem[], name: string): void {
  show(el, items, name);
}

function show(anchor: MenuAnchor, items: MenuItem[], name: string): void {
  track("menu.opened", { menu: name });
  setState({ menu: { anchor, items: trackedMenu(name, items, privateNames(getState())), nonce: ++nonce } });
}

export function closeMenu(): void {
  setState({ menu: null });
}
