import { Copy, Ellipsis, FolderOpen, Star } from "lucide-react";
import { machineOf } from "./spaces";
import { builtins } from "./addons";
import { openExternalFor } from "./actions";
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuTrigger, HoverCard, IconButton, MenuItems, Tooltip } from "./components/ui";
import { GitPreview } from "./HoverPreviews";
import { editorName, overflowMenu } from "./menus";
import { useShortcuts } from "./shortcuts";
import { RowError } from "./RowError";
import { GlyphText } from "./GlyphText";
import { useStore } from "./store";
import type { Worktree } from "./types";

/** The top-middle control plane: name, branch, tags on the left; addon buttons, the editor button, addon marks, and the overflow menu on the right. */
export function WorktreeHeader({ worktree: w }: { worktree: Worktree }) {
  const branch = w.detached ? `detached ${w.head.slice(0, 7)}` : (w.branch ?? "");
  return (
    <div className="wt-header" data-tauri-drag-region>
      <span className="wt-header-name" data-tauri-drag-region>
        <GlyphText text={w.name} dragRegion />
        {w.is_main && <Star className="wt-main-star" aria-label="main worktree" />}
      </span>
      <HoverCard content={<GitPreview worktree={w} />}>
        <span className="wt-header-branch">
          <GlyphText text={branch} effect="hitsujun" />
          {w.git?.dirty ? " *" : ""}
        </span>
      </HoverCard>
      {w.metadata.tags.length > 0 && (
        <span className="wt-header-tags" data-tauri-drag-region>
          {w.metadata.tags.map((t) => `#${t}`).join(" ")}
        </span>
      )}
      <RowError worktreeId={w.id} />
      <HeaderControls worktree={w} />
    </div>
  );
}

function HeaderControls({ worktree: w }: { worktree: Worktree }) {
  return (
    <div className="actionbar" data-tauri-drag-region>
      {builtins.map((a) => {
        const Buttons = a.topbar?.buttons;
        return Buttons && <Buttons key={a.id} worktree={w} />;
      })}
      <EditorButton worktree={w} />
      <FinderButton worktree={w} />
      {builtins.map((a) => {
        const Marks = a.topbar?.marks;
        return Marks && <Marks key={a.id} worktree={w} />;
      })}
      <DropdownMenu>
        <DropdownMenuTrigger render={<IconButton label="More actions" />}>
          <Ellipsis className="icon" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <MenuItems items={() => overflowMenu(w)} />
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

function EditorButton({ worktree: w }: { worktree: Worktree }) {
  const editor = useStore((s) => editorName(s.config?.editor_command));
  const shortcut = useShortcuts();
  const label = editor.charAt(0).toUpperCase() + editor.slice(1);
  const key = shortcut("open_editor");
  const machine = machineOf(w.id);
  return (
    <Tooltip content={<span className="tip-row">Open in {label}{machine ? ` on ${machine}` : ""}{key && <kbd className="tip-kbd">{key}</kbd>}</span>}>
      <Button variant="ghost" size="sm" className="action-btn" onClick={() => openExternalFor(w.id, "editor")}>
        {label}
      </Button>
    </Tooltip>
  );
}

function FinderButton({ worktree: w }: { worktree: Worktree }) {
  const shortcut = useShortcuts();
  const machine = machineOf(w.id);
  return (
    <IconButton label={machine ? `Copy path on ${machine}` : "Reveal in Finder"} shortcut={shortcut("reveal_finder")} className="action-btn" onClick={() => openExternalFor(w.id, "finder")}>
      {machine ? <Copy className="icon" /> : <FolderOpen className="icon" />}
    </IconButton>
  );
}
