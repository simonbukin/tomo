# Commands, keys, menus, and the palette

## The registry rule

Tomo has one command registry. `allActions()` in `app/src/actions.ts`
returns it. It merges three sources:

- the `actions` list in `actions.ts`
- the state commands from `stateActions()`
- every `commands` export in `app/src/commands/*.ts`

Each command has an `id`, a `label`, a `run` function, and a `group`.
These surfaces read the registry by command id:

| Surface | File |
|---------|------|
| Keyboard shortcuts | `App.tsx` and `TerminalPane.tsx`, through `findAction` in `keys.ts` |
| Command palette (Cmd+K) | `Palette.tsx` |
| Context menus | `menus.ts` |
| Shortcut reference (`?`) | `ShortcutReference.tsx` |
| macOS menu bar | `appMenu.ts` |
| Tooltip key chords | `useShortcuts()` in `shortcuts.ts` |

Do not put business logic in a surface. A surface calls `runAction(id)`
or a function from `actions.ts`. To add a command, add it to a file in
`app/src/commands/` and give it a `group`. A test fails when a registry
command has no group.

Groups, in display order: `Navigation`, `Spaces`, `Worktrees`, `Tabs`,
`Panes`, `Agents`, `Editor`, `General`. `COMMAND_GROUPS` in `actions.ts` gives
the groups for the commands in the `actions` list.

## Keybindings

The daemon merges the default keybindings with `[keybindings]` in
`config.toml` and sends the result in `config.keybindings`. A user key
replaces the default key for that command id. `effectiveBindings` in
`shortcuts.ts` adds the keys that the app handles outside the config:
Cmd with `=`, `-`, and `0` for window zoom, and `?` for the shortcut
reference.

`default_keybindings()` in `crates/tomod/src/config.rs` holds the default
keys. Cmd+N runs `new_space` and Shift+Cmd+N runs `create_worktree`
(New worktree…). The New menu in the bottom bar and on Home shows both
keys.

## Keys in an editor pane

An editor pane (see [editor.md](editor.md)) is a CodeMirror view. A key
that has a Tomo binding goes to the window handler first: CodeMirror does
not see it. So Cmd+W closes the pane, Cmd+T opens a new tab, and Cmd+K opens the
palette, as in a terminal. `tomoKeys` in `app/src/editor/cm.ts` does this.

The one exception is Shift with an arrow key and no Alt or Ctrl. That key
extends a selection, so it stays in the editor and does not reach the
window. In an editor pane, Shift+Cmd+Left and Shift+Cmd+Right select to
the line ends and do not change the tab.

| Key | Command | Where |
|-----|---------|-------|
| Cmd+S | `editor_save` (Save file) | registry, default binding |
| Cmd+P | `open_file` (Open file...) | registry, default binding |
| Cmd+F, Cmd+G, Shift+Cmd+G | search, next match, previous match | CodeMirror |
| Cmd+L | go to line | CodeMirror |
| Cmd+Z, Shift+Cmd+Z | undo, redo | CodeMirror; the Edit menu items reach the same history |

## Keys on Home

Home reads single keys while no field, menu, or terminal has the focus
(`homeKey` in `app/src/homeScope.ts`). They are not registry commands: they
act only on Home, and a key with Cmd, Ctrl, or Alt passes through.

| Key | What it does |
|-----|--------------|
| / | search |
| F | open the filter |
| Shift+F | clear the chips and the search |
| J, K | move down and up the rows |
| X | select the row |
| Return | open the row |
| 1 to 9 | switch views |
| Escape | clear the selection |

## Shortcut reference

Press `?` when the focus is not in a terminal and not in a text field.
Type `?` in an empty palette, or run `Keyboard shortcuts` from the
palette or the Help menu. The sheet lists every command that has a key,
in two columns. It also lists the keys of the repo Actions of the
worktree on screen. Type to filter by label, command id, group, or key
text (for example `mod+h`). The footer says where to rebind a key.

The sheet has its own groups, in this order: Go, Make, Tabs, Layout,
Editor, More. `sheetGroupOf` in `shortcuts.ts` puts a command in a group
by its id, else by its registry group. A few commands have a shorter
name on the sheet, for example `Sidebar` and `Right panel`.

## Command palette

Cmd+K opens the palette. The iris grows from the middle in 200 ms and
closes over the result in 140 ms. The input takes keys on the first
frame.

### Just opened

The palette is never blank. It shows two groups:

1. Needs you: the spaces of `needsYouOf`, each with its tile, what it
   asks in grey (`claude asks for a review`), and its glyph.
2. Recent: what you used last, from `ui.paletteRecent` (12 keys at
   most). With fewer than three, the spaces that were active last fill
   the group.

The footer teaches the prefixes and `?` for the shortcut sheet.

### Typing

A typed query searches everything and shows groups: Spaces, Commands,
the addon groups, then Files, Sessions, and Terminal from the daemon.
The group with the best match comes first. A group shows three rows.
Its head shows `+N more`: on Files, Sessions, or Terminal it opens that
scope with the same query; on a store group it shows the whole group.
The footer counts the results. See [search.md](search.md).

The store groups list:

- spaces by name, repo, branch, or tag, and repos
- the tabs of the worktree on screen
- live agents in all spaces (`Go to Claude in Aogashima`)
- the repo Actions of the worktree on screen and runtime endpoints
- every registry command, with its key

The ranking is a pure function, `rankEntries` in `paletteModel.ts`.
It sorts by these keys, in this order:

1. context: the entry belongs to the worktree on screen
2. match: exact, then prefix or word prefix, then substring
3. fuzzy match, fewer gaps first
4. recency: the position in `ui.paletteRecent`

A match in the hint text (repo, branch, tags, command group) counts as a
fuzzy match. An entry that does not match the query does not show.

### Scopes

A prefix typed as the first character becomes a chip in the input, so
the query stays clean: `>` commands, `/` files, `#` tags, `@` sessions,
`$` terminal. Backspace on an empty query leaves the scope. `Open
file...` (Cmd+P) opens the file scope: with no query it lists the files
of the worktree on screen, newest change first (`fs_recent`).

The terminal scope needs three characters. A row shows the line with the
match, the space's tile, and the pane and space on a second line
(`zsh, Higashiura`). Enter opens the tab, scrolls the pane to the line,
and keeps it selected for a moment.

### Actions

The Right arrow on a row opens its action list, when the caret is at the
end of the query. The name shows as a crumb in the input. A space's list
is its row menu, item for item and in the same order: `worktreeMenu`
builds both (rule 01 of the System board, "one list, two doors").
`menuEntries` in `paletteModel.ts` turns a menu into palette rows. A
disabled item stays out. A submenu row, for example `New` or `Copy`,
opens one more level with Enter or Right. Left or Backspace in an empty
input goes back one level. A repo, a file and a tag have lists too.

| Key | In the palette |
|-----|----------------|
| Up, Down | move over every row of every group; the highlight glides in 80 ms |
| Tab | the first row of the next group |
| Shift+Tab | the first row of this group, or of the group before |
| Enter | open or run the row; on a submenu row, open the submenu |
| Right | open the action list of the row |
| Left | go back one level of an action list |
| Backspace | in an empty query: go back one level, or leave the scope |
| `?` | in an empty query: open the shortcut sheet |
| Esc | close |

The selection stays on its row when later hits arrive. A hit that the
daemon found does not go into `ui.paletteRecent`.

## Menus

One primitive draws every menu: `MenuItems` in
`components/ui/menu.tsx`. A row has a 16px icon column, the label in
sentence case, and a right column for a key, a grey hint or a submenu
chevron. Rules separate the groups. An ellipsis means the item asks
first. Only a destructive item is red.

- A menu opens at once on a click. A trigger with `HOVER_OPEN` also
  opens after a 150 ms rest, and gives the pointer 120 ms to cross the
  gap. The menu fades in and drops 4px in 100 ms, and fades out in 80
  ms.
- A submenu opens on a 100 ms rest. Base UI keeps it open while the
  pointer aims at it.
- An item with `accel` shows that key in its right column. The key
  picks the item while focus is in its menu (`pickByKey`). The palette
  does not show `accel` keys, because there a key types into the search.
- `DropdownMenuContent` takes `initialFocus={false}` for a menu that opens
  on a rest: focus stays where it was until the pointer comes into the
  menu.

`menus.ts` builds every menu as a `MenuItem[]`. The builders take the
store state as a parameter, so tests call them with a fixture state.

| Object | Items |
|--------|-------|
| Space | Open, New › · Pin, Rename…, Tags › · Open in (editor), Reveal in Finder, Copy › (Path, Branch, Worktree ID) · Close space… (keeps files), Archive… (keeps branch) or Restore |
| Inbox row | Dismiss · then the space menu |
| New › and the tab row's + | Claude Code 1, Codex 2, OpenCode 3, Pi 4 · Terminal T |
| Tab | Rename, Pin tab or Unpin tab · Move left, Move right · Keep awake, Sleep now (a tab with an agent) · Close, Close others |
| Pane | Wake (a sleeping agent) · Rename…, Copy › (Folder, Session ID) · Kill process tree, Close |
| Editor pane | Save · Open in (editor), Reveal in Finder, Copy › (Path, Relative path) · Close |
| File (inspector) | Open in Tomo, Open in (editor), Reveal in Finder · Copy path, Copy relative path |
| Running Action | open, focus logs, restart, stop · copy › (url, port) |
| Runtime endpoint row | open, focus logs, restart, stop · copy › (url, port) |

In this table `·` stands for a rule. `newTabItems` in `menus.ts` is the
one list behind the New submenu and the tab row's `+` flyout. Only a pick
from the `+` flyout is saved as `ui.newTabPick`. On a space of
another machine, Reveal in Finder becomes `Copy path on <machine>`.

`Move left` and `Move right` call `tab_move` with the new 0-based
position. They are off at the edge between pinned and unpinned tabs.
`Pin tab` and `Unpin tab` call `tab_pin`; the palette has the same two
commands in the `Tabs` group, with no default key. `Keep awake` is a check
that calls `pane_keep_awake`; `Sleep now` calls `pane_sleep` and is grey while
the agent works or waits. A menu item shows a key only when the registry
command acts on that object: for example, the pane menu shows `⌘W` on
`Close` only for the focused pane.

## Tooltips

Every icon-only control is an `IconButton`. Pass `shortcut` to show a
key chord after the label: `shortcut={shortcut("new_tab")}`, where
`shortcut` comes from `useShortcuts()`. The primitive does not read the
store.

## macOS menu bar

`MENU_BAR_LAYOUT` in `appMenu.ts` lists the menus Tomo, File, Edit,
View, Workspace, Pane, Agent, and Help as command ids and native items.
`menuBarSpec` turns the layout into a spec with registry labels and
accelerators from the keybindings. `useAppMenu` gives the spec to
`Menu.new` from `@tauri-apps/api/menu` and calls `setAsAppMenu`. It
builds the menu again when the keybindings change. Each item calls
`runAction(id)`.

- Edit keeps the native Undo, Redo, Cut, Copy, Paste, and Select All
  items. Text fields and the terminal need them.
- A key without Cmd or Ctrl gets no accelerator, because a native menu
  item takes its key from every text field.
- The `core:default` capability includes `core:menu:default`, so the
  menu API needs no new permission.

## Checks that need the live app

The tests cover the builders, the ranking, the palette navigation, and
the menu spec. Do these checks in the installed app:

- The menu bar shows the eight menus with the correct keys.
- A key such as Cmd+T runs once, not twice (the web view and the menu
  item must not both run it). Do this in a terminal and outside it.
- Cmd+C and Cmd+V work in a text field and in a terminal.
- `?` opens the reference outside text fields, and types `?` in them.
- `Move left` or `Move right` work after the daemon call `tab_move` is
  done.
