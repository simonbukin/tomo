import { Plus } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger, IconButton, MenuItems, type MenuSide, type MenuAlign } from "../components/ui";
import { useShortcuts } from "../shortcuts";
import { newMenuItems } from "./newMenuItems";

/** The + that opens the New menu. */
export function NewMenu({ side = "bottom", align = "end", className, tooltipSide }: { side?: MenuSide; align?: MenuAlign; className?: string; tooltipSide?: "top" | "bottom" }) {
  const shortcut = useShortcuts();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<IconButton label="New" tooltipSide={tooltipSide} className={className} />}>
        <Plus className="icon" />
      </DropdownMenuTrigger>
      <DropdownMenuContent side={side} align={align} className="new-menu">
        <MenuItems items={() => newMenuItems(shortcut)} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
