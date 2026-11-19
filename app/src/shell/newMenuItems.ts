import { runAction } from "../actions";
import { openSettingsAt } from "../commands/settings";
import type { MenuItem } from "../components/ui";

/** The New menu: a space, a worktree, or a machine. The bottom bar and the Home head open it. */
export function newMenuItems(shortcut: (id: string) => string | undefined): MenuItem[] {
  return [
    { label: "New space", shortcut: shortcut("new_space"), run: () => runAction("new_space", "menu") },
    { label: "New worktree…", shortcut: shortcut("create_worktree"), run: () => runAction("create_worktree", "menu") },
    { separator: true },
    { label: "Add machine…", run: () => openSettingsAt("machines") },
  ];
}
