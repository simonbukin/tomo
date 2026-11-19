import { Ellipsis } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { machineOf } from "./spaces";
import { builtins } from "./addons";
import { openExternalFor } from "./actions";
import { ActionSlot } from "./ActionSlot";
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuTrigger, IconButton, MenuItems, Tooltip } from "./components/ui";
import { editorName, overflowMenu } from "./menus";
import { branchOf, capitalized, foldedMenu, foldsActions, machineTip } from "./headModel";
import { useShortcuts } from "./shortcuts";
import { RowError } from "./RowError";
import { GlyphText } from "./GlyphText";
import { SpaceAvatar } from "./SpaceAvatar";
import { TabBar } from "./Tabs";
import { useStore } from "./store";
import type { Worktree } from "./types";

/**
 * The space's head: who (tile, name, and the machine when it is not this Mac), a rule, the tabs with the new tab
 * button at their end, then the actions and the overflow menu. The branch is the name's tooltip.
 */
export function WorktreeHeader({ worktree: w, sidebarOpen = true }: { worktree: Worktree; sidebarOpen?: boolean }) {
  const machine = machineOf(w.id);
  const branch = branchOf(w);
  const head = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = head.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const resizes = new ResizeObserver(() => setWidth(el.clientWidth));
    resizes.observe(el);
    return () => resizes.disconnect();
  }, []);
  const fold = foldsActions(sidebarOpen, width);
  return (
    <div className="wt-header" ref={head} data-fold={fold || undefined} data-tauri-drag-region>
      <SpaceAvatar w={w} />
      <Tooltip content={<span className="mono">{branch ? `${branch}${w.git?.dirty ? " *" : ""}` : w.path}</span>}>
        <span className="wt-header-name">
          <GlyphText text={w.name} dragRegion />
        </span>
      </Tooltip>
      {machine && <MachineChip name={machine} />}
      <span className="wt-header-rule" aria-hidden />
      <TabBar worktreeId={w.id} />
      <RowError worktreeId={w.id} />
      <HeaderControls worktree={w} fold={fold} />
    </div>
  );
}

function MachineChip({ name }: { name: string }) {
  const machine = useStore((s) => s.machines.find((m) => m.name === name));
  return (
    <Tooltip content={machineTip(name, machine)}>
      <span className="wt-machine-chip">on {name}</span>
    </Tooltip>
  );
}

function HeaderControls({ worktree: w, fold }: { worktree: Worktree; fold: boolean }) {
  const editor = useStore((s) => capitalized(editorName(s.config?.editor_command)));
  return (
    <div className="actionbar" role="group" aria-label="Actions" data-tauri-drag-region>
      {!fold &&
        builtins.map((a) => {
          const Buttons = a.topbar?.buttons;
          return Buttons && <Buttons key={a.id} worktree={w} />;
        })}
      {!fold && <EditorButton worktree={w} label={editor} />}
      {!fold && !machineOf(w.id) && <FinderButton worktree={w} />}
      {builtins.map((a) => {
        const Marks = a.topbar?.marks;
        return Marks && <Marks key={a.id} worktree={w} />;
      })}
      <DropdownMenu>
        <DropdownMenuTrigger render={<IconButton label="More actions" />}>
          <Ellipsis className="icon" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <MenuItems items={() => (fold ? foldedMenu(w, editor) : overflowMenu(w))} />
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

function EditorButton({ worktree: w, label }: { worktree: Worktree; label: string }) {
  const shortcut = useShortcuts();
  const key = shortcut("open_editor");
  const machine = machineOf(w.id);
  return (
    <Tooltip content={<span className="tip-row">Open in {label}{machine ? ` on ${machine}` : ""}, outside Tomo{key && <kbd className="tip-kbd">{key}</kbd>}</span>}>
      <Button variant="subtle" size="sm" className="action-btn" aria-label={label} onClick={() => openExternalFor(w.id, "editor")}>
        {label}
        <ActionSlot kind="outside" />
      </Button>
    </Tooltip>
  );
}

function FinderButton({ worktree: w }: { worktree: Worktree }) {
  const shortcut = useShortcuts();
  const key = shortcut("reveal_finder");
  return (
    <Tooltip content={<span className="tip-row">Reveal in Finder{key && <kbd className="tip-kbd">{key}</kbd>}</span>}>
      <Button variant="subtle" size="sm" className="action-btn" aria-label="Finder" onClick={() => openExternalFor(w.id, "finder")}>
        Finder
        <ActionSlot kind="outside" />
      </Button>
    </Tooltip>
  );
}
