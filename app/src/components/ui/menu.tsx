import { Menu } from "@base-ui/react/menu";
import { Check, ChevronRight } from "lucide-react";
import { useRef, type ComponentProps, type FocusEvent, type ReactNode } from "react";
import { cx, type WithClassName } from "./cx";
import { pickByKey, tidySeparators } from "./menuItems";

/** Declarative menu description. Rendering always goes through the Base UI menu parts. */
export type MenuItem =
  | { separator: true }
  | {
      label: string;
      icon?: ReactNode;
      /** A window key chord, shown in the right column. */
      shortcut?: string;
      /** One key that picks the item while its menu is open, shown in the right column. */
      accel?: string;
      /** A grey word in the right column: what the item keeps or where it goes. */
      hint?: string;
      danger?: boolean;
      disabled?: boolean;
      checked?: boolean;
      className?: string;
      run?: () => void;
      submenu?: MenuItem[];
    };

export type MenuEntry = Exclude<MenuItem, { separator: true }>;

export type MenuSide = "top" | "bottom" | "left" | "right" | "inline-start" | "inline-end";
export type MenuAlign = "start" | "center" | "end";

const SUBMENU_REST_MS = 100;

export const DropdownMenu = Menu.Root;
export const DropdownMenuTrigger = Menu.Trigger;

type PopupProps = Pick<ComponentProps<typeof Menu.Popup>, "className" | "children" | "finalFocus">;

interface ContentProps extends WithClassName<ComponentProps<typeof Menu.Positioner>> {
  /** False keeps focus where it was when the menu opens, until the pointer comes into the menu. Base UI's menu has no such prop. */
  initialFocus?: boolean;
  finalFocus?: PopupProps["finalFocus"];
}

/** Mounts with each open, so the pointer flag starts clear every time. */
function Popup({ initialFocus, ...rest }: PopupProps & { initialFocus: boolean }) {
  const pointed = useRef(false);
  const keepFocusOutside = (e: FocusEvent<HTMLDivElement>) => {
    const from = e.relatedTarget;
    if (initialFocus || pointed.current || !(from instanceof HTMLElement) || e.currentTarget.contains(from)) return;
    from.focus({ preventScroll: true });
  };
  return <Menu.Popup {...rest} onKeyDown={pickByKey} onFocus={keepFocusOutside} onPointerMove={() => (pointed.current = true)} />;
}

export function DropdownMenuContent({ children, className, side = "bottom", align = "start", sideOffset = 4, initialFocus = true, finalFocus, ...rest }: ContentProps) {
  return (
    <Menu.Portal>
      <Menu.Positioner className="menu-positioner" side={side} align={align} sideOffset={sideOffset} collisionPadding={8} {...rest}>
        <Popup className={cx("menu-popup", className)} initialFocus={initialFocus} finalFocus={finalFocus}>
          {children}
        </Popup>
      </Menu.Positioner>
    </Menu.Portal>
  );
}

interface SideProps {
  shortcut?: string;
  accel?: string;
  hint?: string;
}

function ItemSide({ shortcut, accel, hint }: SideProps) {
  if (shortcut || accel) return <span className="menu-shortcut">{shortcut ?? accel?.toUpperCase()}</span>;
  return hint ? <span className="menu-hint">{hint}</span> : null;
}

function ItemBody({ icon, checked, children, ...side }: SideProps & { icon?: ReactNode; checked?: boolean; children: ReactNode }) {
  return (
    <>
      <span className="menu-icon">{checked ? <Check className="icon" /> : icon}</span>
      <span className="menu-label">{children}</span>
      <ItemSide {...side} />
    </>
  );
}

export interface DropdownMenuItemProps extends WithClassName<ComponentProps<typeof Menu.Item>> {
  icon?: ReactNode;
  shortcut?: string;
  accel?: string;
  hint?: string;
  danger?: boolean;
}

export function DropdownMenuItem({ icon, shortcut, accel, hint, danger, className, children, ...rest }: DropdownMenuItemProps) {
  return (
    <Menu.Item className={cx("menu-item", danger && "menu-danger", className)} data-accel={accel?.toLowerCase()} {...rest}>
      <ItemBody icon={icon} shortcut={shortcut} accel={accel} hint={hint}>
        {children}
      </ItemBody>
    </Menu.Item>
  );
}

export interface DropdownMenuCheckboxItemProps extends WithClassName<ComponentProps<typeof Menu.CheckboxItem>> {
  shortcut?: string;
}

export function DropdownMenuCheckboxItem({ shortcut, className, children, checked, ...rest }: DropdownMenuCheckboxItemProps) {
  return (
    <Menu.CheckboxItem className={cx("menu-item", className)} checked={checked} {...rest}>
      <ItemBody shortcut={shortcut} checked={checked}>
        {children}
      </ItemBody>
    </Menu.CheckboxItem>
  );
}

export function DropdownMenuSeparator(props: WithClassName<ComponentProps<typeof Menu.Separator>>) {
  return <Menu.Separator className="menu-sep" {...props} />;
}

export function DropdownMenuLabel({ className, ...rest }: WithClassName<ComponentProps<typeof Menu.GroupLabel>>) {
  return <Menu.GroupLabel className={cx("menu-group-label", className)} {...rest} />;
}

export const DropdownMenuGroup = Menu.Group;

/** A row that opens one level deeper on a 100 ms rest. Base UI keeps it open while the pointer aims at it. */
export function DropdownMenuSub({ label, icon, disabled, children }: { label: ReactNode; icon?: ReactNode; disabled?: boolean; children: ReactNode }) {
  return (
    <Menu.SubmenuRoot disabled={disabled}>
      <Menu.SubmenuTrigger className="menu-item" disabled={disabled} delay={SUBMENU_REST_MS}>
        <span className="menu-icon">{icon}</span>
        <span className="menu-label">{label}</span>
        <ChevronRight className="icon menu-chevron" />
      </Menu.SubmenuTrigger>
      <Menu.Portal>
        <Menu.Positioner className="menu-positioner" sideOffset={-4} alignOffset={-5} collisionPadding={8}>
          <Menu.Popup className="menu-popup" onKeyDown={pickByKey}>
            {children}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.SubmenuRoot>
  );
}

/** Renders a declarative item list with the menu parts above. Accepts a function so items are computed when the menu opens. */
export function MenuItems({ items }: { items: MenuItem[] | (() => MenuItem[]) }) {
  const list = tidySeparators(typeof items === "function" ? items() : items);
  return (
    <>
      {list.map((it, i) => {
        if ("separator" in it) return <DropdownMenuSeparator key={i} />;
        if (it.submenu) {
          return (
            <DropdownMenuSub key={i} label={it.label} icon={it.icon} disabled={it.disabled}>
              <MenuItems items={it.submenu} />
            </DropdownMenuSub>
          );
        }
        if (it.checked !== undefined) {
          return (
            <DropdownMenuCheckboxItem key={i} checked={it.checked} disabled={it.disabled} shortcut={it.shortcut} onCheckedChange={() => it.run?.()}>
              {it.label}
            </DropdownMenuCheckboxItem>
          );
        }
        return (
          <DropdownMenuItem key={i} icon={it.icon} shortcut={it.shortcut} accel={it.accel} hint={it.hint} danger={it.danger} disabled={it.disabled} className={it.className} onClick={() => it.run?.()}>
            {it.label}
          </DropdownMenuItem>
        );
      })}
    </>
  );
}

export type MenuAnchor = { x: number; y: number } | Element;

export interface AnchoredMenuProps {
  open: boolean;
  anchor: MenuAnchor;
  items: MenuItem[] | (() => MenuItem[]);
  onOpenChange: (open: boolean, reason?: string) => void;
  onOpenChangeComplete?: (open: boolean) => void;
  side?: MenuSide;
  align?: MenuAlign;
}

/**
 * A menu opened by code at a point or next to an element. It still renders a zero-size
 * trigger at the anchor: Base UI registers a root menu's floating node through its trigger,
 * and without one every submenu counts as a sibling and closes the root when it opens.
 */
export function AnchoredMenu({ open, anchor, items, onOpenChange, onOpenChangeComplete, side, align }: AnchoredMenuProps) {
  const point = !(anchor instanceof Element);
  const at = point ? anchor : { x: 0, y: 0 };
  return (
    <Menu.Root open={open} onOpenChange={(o, d) => onOpenChange(o, d.reason)} onOpenChangeComplete={onOpenChangeComplete}>
      <Menu.Trigger nativeButton={false} render={<span className="menu-anchor" style={{ position: "fixed", left: at.x, top: at.y, width: 0, height: 0 }} aria-hidden tabIndex={-1} />} />
      <DropdownMenuContent anchor={point ? undefined : anchor} side={side ?? (point ? "right" : "bottom")} align={align ?? "start"} sideOffset={point ? 0 : 4}>
        <MenuItems items={items} />
      </DropdownMenuContent>
    </Menu.Root>
  );
}
