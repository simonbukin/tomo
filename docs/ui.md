# UI foundation

Tomo's frontend is React, Vite, TypeScript, xterm.js, Lucide, and Base UI.
Base UI solves interaction. Tomo owns the design. The result must feel like
Tomo, not like a component library.

## Rules

- Before you build a menu, dialog, popover, tooltip, select, button, or
  command surface, use `app/src/components/ui/`. Do not hand-roll a generic
  interaction primitive.
- Files in `components/ui` know nothing about worktrees, agents, repos, or
  the store. They take props and use CSS classes from `app/src/styles/ui.css`.
- Product components live next to the feature (`Sidebar.tsx`, `Home.tsx`,
  `WorktreeHeader.tsx`). They call the primitives and the store.
- Style with Tomo CSS classes and tokens. No utility-class soup in product
  code. No hard-coded colors in components.
- Every icon-only control is an `IconButton` with a `label`. The label is
  the tooltip and the accessible name. Pass `shortcut` when a registry
  command does the same thing, so the tooltip shows its key.
- Keys, the palette, context menus, the shortcut reference, and the menu
  bar read one command registry. See `docs/keyboard.md`.
- Use `ConfirmDialog` for every confirmation. Pass `destructive` only when
  the action cannot be undone.
- Use Popover for small anchored UI. Use Dialog only when the user must
  finish a task before they continue.

## Worktree rows and the hover card

A sidebar row is a minimal card. It shows enough to act on, and it cuts
nothing off: its text wraps and it has no ellipsis. The one exception is the
ticker of a working agent, which keeps to one line (see "Glyph motion"). The hover card on the row
shows everything. Both use the rules in `app/src/rowModel.ts` (pure
functions) and the line components in `app/src/WorktreeLines.tsx`.

The row says who at the left and the state at the right ("option E"). It has
four columns: the lead column (the space avatar on the name line, the program
icon of each agent on its agent line), one text edge for every name, branch
and line, the links, and a trail column as wide as the lead column that holds
every state mark: of the space, of each agent, and of each subagent. So the
state of the whole sidebar reads down one column at the right. The avatar has
no badge. The look sets the measures (herdr: lead centre 25px, text 44px,
trail centre 26px from the right; slab: 23, 41 and 22). Every height is a
multiple of 4:

1. The name line (20px): the row mark, the name, the main star, and at the
   right the links that addons give, such as pull requests. The links are
   one slot: the icons of the three newest overlap, the newest in front, then
   the text of the newest (`#412`) and `+2` for the others. An icon has the
   color of its state, and an outline in the color of the row, so an icon in
   front does not cut the one behind it. A link that names a ticket of the
   worktree, such as a pull request whose branch names `ENG-12`, counts with
   that ticket (`linkGroups`).
2. The branch line (16px, mono): the repository of a worktree in a quiet
   color and ` · `, then the whole branch, then `*` for changes and `!2` in
   red for conflicts. A loose space has no branch line. Ahead and behind are
   only in the hover card.
3. Groups of 20px lines, 4px between the groups, in this order:
   - problems: an archive in progress, an operation that failed (archive,
     restore, rename; a click dismisses it), a checkpoint that asks for a
     review, and a folder that is not on disk.
   - agents: one line for each live agent, then its
     subagents one level in, behind a thin guide, with their marks in the
     trail column. A closed space folds its subagents into `· N subagents`,
     but a subagent that needs you or crashed stays visible. The open space
     shows every subagent.
     An idle or sleeping agent keeps its line, so a turn that starts or
     ends changes a mark and never the height of the row. The line shows the kind (`claude`) and only the words that the mark
     cannot say: what a working agent does now (the ticker), the question
     when it needs you, the exit code when it died, `no signal`, and
     `waking`.
   - apps: a running app and its port (`web  :3003`), or a crash of an
     Action (`Storybook  exited -1`, red). Addons give these lines.

The row mark shows the first problem. If there is no problem, it shows the
lead agent (see "Status vocabulary"). A worktree with no agent shows the
mark of its first app. Tags are not on the row.

The hover card is 420px wide and uses the same grid and lines. The head has
the mark, the name, the last activity at the right, and the path. Then come
sections with a 1px rule between them: problems, agents (with the session,
the state in words, and the run time; each subagent with its kind and its
age), apps (the address and the uptime, or the crash and its time), git (the
branch, the upstream with ahead and behind, the changes, the conflicts),
links (each ticket with its pull requests one level in, the newest first:
the text, the title, the facts, `this branch` on the link of the branch now,
and the age; a click opens a link, and a right click gives Open, Copy link,
and Copy with its text), and a last block
with the tags and the age of the worktree.

A Home card and a Home list row keep their own layout. Their agent, subagent,
and app lines are the same line groups as the sidebar row
(`WorktreeLines`), and their links are the same links (`WorktreeLinks`). The
board card shows the name, the repo, the lines, then `+12 −4` when the diff
is not empty.

## The sidebar is the inbox

The sidebar has one destination, Home, and then the spaces. There is no
Activity, Agents, Apps, or Reviews page: Home and this group take their
place (see "Home" below).

A space is a room in a house: the sidebar is one flat list of rooms, one
level deep. Nothing folds, and there is no chevron, no lens, and no
repository head. Tags are a filter on Home, not a way to arrange the
sidebar. From the top (`sidebarList` in `app/src/sidebarList.ts`):

1. **Needs you**, when a space needs the person.
2. The pinned spaces, from any machine. A pin mark on the row says it;
   there is no `pinned` head.
3. The open spaces of this Mac.
4. For each other machine, a plain head and its open spaces. The heads show
   only when another machine exists; then this Mac has a head too. A head
   does not fold. Its `+` makes a space on that machine, and its context
   menu dials or removes the machine.

Each space shows once. A worktree row shows its repository before its
branch; a loose space shows nothing extra. The head of the list is `spaces`,
with the sort menu and `+` (⌘N) for a new space.

- **Needs you.** A group at the top of the list holds each space that needs
  the person (`needsYou` in `app/src/needsYou.ts`):
  - an agent or subagent that waits now. This always counts, also in a
    closed space.
  - a dead agent that nobody saw, only in an open space.
  - a crash or a checkpoint that nobody viewed or resolved, only in an open
    space.

  An open space has tabs; the space on screen counts as open while its
  first tab starts. So a space that the person closed and left does not
  stay in the group with an old review or an old crash. Waiting comes
  first, then crashes, then reviews; in each kind the longest wait comes
  first, so a new item does not push the others down. A waiting agent waits
  from the time of its open `waiting` item, also after the person viewed it,
  because each report of the agent changes `updated_at_ms`. A space of
  another machine shows `on <machine>`. The group hides when it is empty.
- **Dismiss.** A row in the group that has no waiting agent has a dismiss
  button on hover, and `dismiss` in its context menu. The head has
  `dismiss all`. A dismiss resolves the checkpoints of the space
  (`checkpoint_resolve`), marks its crashes as viewed (`attention_view`),
  and marks its dead agents as seen (`agent_seen`). It never stops a
  process. An agent that waits leaves the group when the person answers it.
- **Jump.** `next_needs_you` (`mod+j`) opens the next space of the group and
  focuses the agent that waits, else the dead agent that nobody saw. The
  focus marks that agent as seen, so its space leaves the group. After the
  last space, the jump goes back to the first.
  The palette has it as "Next space that needs you".
- **Dock badge.** The app shows the count of the group on its dock icon, and
  clears it at 0. The badge, `mod+j`, and the rail read the same list.

## Home

Home answers "where was I". The global views are `home`, `worktree`, and
`settings`, and the views of addons. Activity, Agents, and Apps are not
views: their data shows on Home, on the rows, and in the palette. A saved
`view` that is not a view now opens Home.

With no search, no filter, and no scope, Home shows these sections, in this
order (`app/src/HomeOverview.tsx`). Loose spaces are enough: Home shows
`No repositories yet.` only when there is no repository and no active space.

1. **Since you left.** `now` lists what needs you and what ended without
   you: waiting agents, open checkpoints, crashes, finished turns, and agents
   that died unseen. The worst comes first: needs you, failed, finished. Then
   come the news after the mark, the newest first: the events whose kind view
   has `since: true` (`hook_failed`, `action_crashed`, `pr_merged`), and the
   lines of the `homeSince` addon slot. The head shows the counts. Six lines
   show, then `show N more`. With nothing to show, one line says
   `Nothing new since 14:02.` A click goes to the pane, the space, the
   address, or a section of Home.
2. **Spaces.** The open spaces of this Mac, then of each machine, with the
   state of each machine. A machine with no open space still has its head.
   In a machine, a space that needs you comes first, then failed, working,
   finished, then the most recently used. A row is one line: the avatar with
   the lead mark, the name, the repo and the branch, what the lead agent
   does (`Claude needs you`), the links, and the age.
3. **Reopen.** The six most recently used closed spaces, and `all N closed`,
   which opens the Reopen mode of ⌘N. `import a session` opens the Import
   mode, with the number of sessions that `session_scan` finds on this Mac.
4. **The sections of addons** (`homeSections`), such as the pull requests of
   the GitHub addon. See [features/github.md](features/github.md#reviews).

The mark of the summary is `homeSeenMs` in UI state. Tomo sets it when the
person leaves Home (`setUi` changes `view` from `home`) and when the window
loses focus. A search or a scope inside Home hides the overview and does not
move the mark. While Home shows, the mark stays the same, so a line does not
leave while a person reads it. When the window gets focus back after 60 s or
more, the summary starts from the moment that it lost focus. With no mark yet, the summary looks back 12 h. The
pure rules are in `app/src/sinceYouLeft.ts` with unit tests.

A search, a filter, or a scope (a repo or a tag) shows the list or the board
of worktrees as before. Up and Down move the focus between the rows of Home,
Home and End go to the first and the last row, and Down in the search field
goes to the first row (`app/src/listKeys.ts`). Enter opens the row.

The palette keeps `Since you left` (the command `activity`) and
`Pull requests to review` (`reviews`). Each opens Home at its section.
`tomo activity` prints the events, and the palette search finds an activity
detail.

The store loads 200 events with `activity_list` when Home opens, prepends
`activity_added` events, and keeps at most 500 in memory. Every daemon call
fails soft: an empty list, no toast.

## New worktree dialog

The branch field is the `Combobox` primitive, not a plain input. It lists the
branches of the repository from the daemon call `branch_list`, newest commit
first. Typing filters the list, and text that matches nothing stays in the box,
so a branch name from a pull request works with one paste.

- Picking a branch that exists turns `create this branch` off.
- Picking a branch that only a remote has keeps `create this branch` on and
  starts it from `<remote>/<name>`, which the dialog shows as
  `tracks origin/<name>`.
- An empty box is valid. The placeholder shows the branch the daemon will make:
  `branch_prefix` plus the worktree name (see [data-model.md](data-model.md)).
  The Create button is enabled with an empty box.
- Keyboard: type, arrow to a branch, Enter creates. Enter with nothing
  highlighted creates from the text in the box.

## Sidebar order, appearance, and terminal keys

- The main worktree of a repo shows a star. On Home it sorts first in its
  group. The sidebar sorts it with the other spaces.
- A worktree row is as tall as its lines. A quiet row is 52 px: the name
  line and the branch line. Its text wraps and never cuts with an ellipsis,
  apart from the one-line ticker of a working agent.
  See "Worktree rows and the hover card". The row menu shows on hover, over
  the links.
- The sort menu orders the spaces of each machine by name, recent,
  created, attention, or manual. The pinned spaces sort the same way; in
  the manual sort they keep the order of `pinned`.
- Drag a row to reorder it in its own list: the pinned spaces, or the
  spaces of one machine. The first drop switches the sidebar to `manual`
  sort and keeps the order that was on screen for everything else. The
  order lives in UI state: `manualOrder` per machine (`machine:` for this
  Mac, `machine:<name>` for another) and `pinned`. An order that was saved
  per repository before the flat sidebar still loads, one repository after
  the other. The old `lens`, `collapsedRepos`, and `repoOrder` load without
  an error and are dropped. Dragging uses dnd-kit pointer and keyboard
  sensors: HTML5 drag and drop is unreliable in the Tauri webview.
- Cmd or Ctrl with `+`, `-`, and `0` zooms the whole window through the
  webview zoom. The bottom status slot shows the new zoom. `Reset zoom` in
  the View menu goes back to 100 %.
- The Settings dialog (⌘,, the bottom strip button, or `Settings…` in the
  palette) edits `config.toml` through `config_set`: theme, accent, color
  overrides, terminal font, keybindings, agents, notifications, archive
  cleanup, and the editor. `config.toml` is the source of truth for theme
  and terminal font. Only the zoom lives in UI state. See
  [theming.md](theming.md).
- Shift+Enter in a terminal sends ESC CR instead of a bare CR, so Claude
  Code, Codex, and Pi insert a newline. The mapping is `keyOverride` in
  `appearance.ts`, with a unit test.

## Tabs, panes, and dividers

- The `+` after the last tab opens a new tab (terminal, claude, codex, pi)
  or splits the focused pane of the current tab (`split right`,
  `split down`, `split with` an agent). Each pane header also
  has split right and split down buttons.
- A tab chip shows what leads the tab: the process icon of the agent or the
  command, the file icon when the lead pane is an editor, or the amber dot
  when an agent waits.
- Drag a tab to reorder it. The other tabs stay in place; an accent line
  shows where the tab lands. The strip changes at once, then the
  `tabs_changed` snapshot from `tab_move` wins. The order persists.
- Pin a tab with `pin tab` in its menu or in the palette (`tab_pin`,
  `tomo tab pin`). The daemon stores the pin. A pinned tab is one 28 px
  square at the left of the strip: the process icon and a small state
  mark, with no title and no close button. The title is in the tooltip,
  and a rename opens a dialog. Pinned tabs never shrink.
- Pinned tabs always come before unpinned tabs. A drag or `move left`
  and `move right` never pin or unpin: the tab stays inside its own group,
  and the daemon clamps the position to that group. A new pin goes to the
  end of the pinned tabs; an unpin goes to the start of the unpinned tabs.
- The mark of a tab: the agent mark when an agent runs in the tab.
  Otherwise, for a tab that a pane-mode hook opened: `working` while the
  hook command runs, `done` when it exits 0, and `dead` when it exits with
  another code. A plain shell has no mark. The hook script prints a
  private OSC (`ESC ] 7771 ; tomo-hook-exit=<code> BEL`) that the daemon
  reads into `hook_exit_code` on the pane. It is memory only, so the hook
  mark goes away after a daemon restart.
- `next_tab` and `prev_tab` include pinned tabs, in strip order. A pinned tab closes with the same confirmation as other tabs.
- Drag a pane by its title chip in the legend. The terminal body never
  starts a drag, so text selection works as before. While the drag is
  active, a translucent shape shows the layout that the drop makes, not the
  region under the pointer: the box the pane takes, with the box the target
  keeps as a dashed outline. The outer quarter of each side splits that side
  (`split left`, `split right`, `split up`, `split down`), and the middle
  swaps the two panes. The shape moves at `--dur-open` and `--ease-out`, and
  the region holds until the pointer moves 10 px, so a boundary does not
  flicker. Escape cancels.
- Drop a pane on another tab to add it to that tab as a right split. If
  the pane was the last one of its tab, that empty tab closes; no process
  stops. A tab that already holds `max_panes_per_tab` panes refuses the
  drop. Panes never move to another worktree.
- A pane whose agent sleeps shows `SleepView`: the saved terminal in a
  read-only xterm under a bar that says `asleep · a key or a click wakes the
  agent`. Scroll, select, copy, and Cmd-K terminal search work. A key or a
  click (not a drag) calls `pane_wake`; the key is not sent. App shortcuts
  and Cmd chords still work. While the agent resumes, the bar says
  `waking…`, and the live terminal comes back at the first hook event. The
  pane menu has `wake` and a `keep awake` check. In Cmd-K, a sleeping
  agent shows as `wake Claude · <worktree>`.
- A drop always calls `pane_move`, which uses the same split-tree
  functions as the commands. `LayoutDnd.tsx` holds the one drag context
  for the tab strip and the split layout, and it draws the preview.
  `layoutModel.ts` holds the pure helpers (drop region from the pointer,
  the region that holds at a boundary, the box of each pane, the boxes
  after a move, tab reorder) with unit tests. The preview calls the same
  `movePane` as the drop, so the picture cannot disagree with the result.
- An editor pane keeps its buffer, its undo history, and its scroll when
  the tab switches away or the pane moves. The legend and the tab show `●`
  before the file name while the buffer has edits. See [editor.md](editor.md).
- Dividers are invisible until hover. The grab area is 8 px wider than
  the line. Double-click a divider to set that split to 50/50.
- Rest the pointer on a background terminal tab to see the last lines of
  its output (`pane_tail`, plain text, no terminal rendering).
- Home board: group by `tag` gives one column for each tag and one column
  for no tag. A worktree with two tags has a card in each column. Drag a
  card from column A to column B to replace tag A with tag B. A drop on the
  no-tag column only removes tag A. The order inside a column stays the
  configured sort.

Keyboard parity (palette groups `Tabs` and `Panes`, defaults in
[data-model.md](data-model.md)): `move_tab_left`, `move_tab_right`,
`move_pane_left/right/up/down` (swap with the neighbor in that direction),
and `equalize_panes`.

The torture page (`#ui-torture`) has a tab strip and a nested pane grid on
local state. Use it to try every drop region, a drop on self, a cancel, and
a small window. A line under the grid names the pane under the pointer and
its region, so you can see the preview and the region together.

## Status glyphs

`app/src/glyphs.ts` holds the one status vocabulary:

```text
● working    ◉ needs you    ○ idle    ■ done    ✓ complete    × failed    ? no signal
```

A live mark is always a square. Motion and fill tell the states apart, then
color. The mark means one thing on every surface: the sidebar row, the Home
card and row, the rail, tabs, the pane legend, the hover card, and a
subagent line (the same mark at 6px). [agent-states.md](agent-states.md) is the source of these rules.

| Mark | Status | Meaning | Tooltip |
|------|--------|---------|---------|
| green, all cells twinkle | working | a turn is in progress, or a subagent of the agent runs | `working · 2 min` |
| green, all nine cells, still | done | the turn finished and nobody has looked at the pane since | `done · finished 3 min ago` |
| amber plus, beats in unison | needs | the agent waits for an answer or a permission | `needs you` |
| grey center cell | idle | the agent is alive, has no turn, and was seen | `idle` |
| red X | failed | the agent ended with a failure | `dead · exited` |
| grey corners | unknown | Tomo has no hook events from the agent | ``no signal · run `tomo integrations install` `` |
| grey Z | sleeping | Tomo ended the idle agent; a key wakes it | `sleeping · idle 2 h · a key wakes it` |
| green Z | sleeping-done | the agent slept after a turn that nobody looked at | `sleeping · done 2 h · a key wakes it` |
| grey, all cells twinkle | archiving | Tomo checkpoints and removes the worktree | `archiving` |
| no mark | none | no agent |  |

The mark is one 9px SVG with a 3×3 grid of 3px cells. The lit cells are one
path, so lit neighbours make one solid block with no seam at any zoom. The
unlit cells are a second path at the ghost opacity. Working and archiving
draw nine cells with a live twinkle from `app/src/twinkle.ts`: sparks land
on random cells at random times, warm their neighbours, and fade. The 6px
subagent mark is the same SVG, so each cell is 2px. Color says what, motion
says busy, and the pattern tells the still states apart. A span around the
SVG holds the `state` class, the `data-mark` attribute, and the tooltip. With
`prefers-reduced-motion`, nothing twinkles or beats. A state that the CPU fallback estimated
(`AgentPresence.estimated`) looks the same, and its tooltip ends with
`(estimated from CPU)`. `complete` (the green ring) is for work that
ended, such as a merged PR or an Action that exited 0. It is not an agent
mark.

`StateMark`, `AgentMark`, and `WorktreeMark` in `app/src/StateMark.tsx` draw
every mark. `effectiveState` in `glyphs.ts` shows a done or idle agent with a
running subagent as working. `worktreeLead` in `app/src/homeQuery.ts` picks
the agent whose mark is the worktree mark, first match wins: needs you, dead
and not seen, working, done, dead and seen, idle, no signal, sleeping after
done, sleeping. An awake agent always wins over a sleeping one. Only agents
count. `agentMark` in `glyphs.ts` gives the mark of one agent. A crash of an Action is an app line (`storybook  exited 1`) and a red
square on its own Action button, never the mark of the lead agent. It stays in the
attention list.

`useAgentSeen` in `app/src/agentSeen.ts` calls `agent_seen` when an agent
pane has focus in a focused, visible window. When the turn ends while you
look, it waits 1.5 s first, so the done mark is visible. A sidebar row, a Home card, and a Home list row each grow one 20px line
for each subagent, one level in under its agent. They show every subagent,
with no count of the rest.

`agentStatus` maps agent states onto it. `activityStatus` in
`app/src/activityKinds.ts` maps activity kinds onto it through the kind
registry (see [activity.md](activity.md)). Dense rows (sidebar, Home, tabs, checkpoint banner) draw the
square `.state` mark from `StateMark` or `dotClass(status)`. Text surfaces (palette hints) print
`GLYPH[status]`. Do not add a glyph
or a status color for one feature.

## Hover previews

`HoverCard` (`components/ui/preview-card.tsx`, Base UI `PreviewCard`) opens
after 500 ms on hover. `app/src/HoverPreviews.tsx` renders the content from
data that the client already has:

- agent signal: kind, state, short session id, time since the last state
  change
- runtime signal and the endpoint arrow on an Action button: label,
  host:port, process and pid, time since discovery
- worktree header branch: ahead/behind, changed and untracked files,
  `+ins −del`, head, path

Clicks inside a card do not reach the row under it.

## Notifications

See [notifications.md](notifications.md) for the full model. In short: a
small success that the user started is a status message in the bottom strip
(`✓ Copied path`). A failure or an exceptional event is a toast in the dock
at the bottom right, above the strip. Tomo internals go to Diagnostics, not
to a toast and not to Activity. A dismissed toast never resolves attention.

A new attention item goes through `attentionDelivery` in
`app/src/notifyRoute.ts`. The in-app indicators (sidebar dot or rail `◉`,
tab dot, the Home count in the rail) always render from state:

| Tomo window | Crash | Waiting agent | Human checkpoint |
|-------------|-------|---------------|------------------|
| not focused | toast + desktop | desktop | chime + toast + desktop |
| focused, elsewhere | toast with `Logs` and `Restart` | nothing extra | chime + toast with `Open` and `Resolve` |
| focused on that pane | nothing extra | nothing extra; marked seen | chime |

Desktop notifications use `tauri-plugin-notification` and need
`[notifications] desktop`. The chime plays only when `[notifications] sounds`
is on.

## Palette search

A typed query in the palette shows groups. [search.md](search.md) has the
sources, the prefixes, and the numbers.

- A group header is one unit high: the group name in mono `--fs-0` and
  `--fg-3`, with a line above it. It shows `searching…` while its daemon
  source has not finished, and `+N` when a group that no prefix narrows to
  has more hits.
- A name hit is one unit high. A content hit (a session message, a
  terminal line, an activity detail) is two units high: the label and
  `worktree · age` on the first line, the snippet in mono `--fs-1` on the
  second.
- `mark` shows the match: the substring, or the characters of a fuzzy
  match. It uses `--accent-soft`; on the active row it is a lighter
  mix of `--bg`.
- `+N more in files` is a row of its own, with the prefix in a key cap.
- The footer lists the prefixes while the query is empty, and the keys
  while a query is typed.

`app/src/searchModel.ts` holds the pure parts (scope, groups, rows,
highlight). `app/src/search.ts` holds the daemon hook and what Enter does.

## Terminal links and file drop

- Move the pointer over a URL or a file path in a terminal: a light dotted
  line shows under it. Hold Cmd: the line is solid and the pointer changes.
  A plain click does nothing. xterm draws only a solid underline, so the
  dotted line is an element over the cells of the link (`.term-link-hint`).
- Cmd-click a URL: the system browser opens it.
- Cmd-click `path`, `path:line`, or `path:line:col` inside the worktree:
  an editor pane opens the file at that place (see [editor.md](editor.md)).
  A pane that already shows the file takes the focus. A path outside the
  worktree goes to the daemon call `open_location`, which starts
  `editor_command` at that place. See `editor_command` in
  [data-model.md](data-model.md).
- A relative path resolves against the pane cwd first, then against the
  worktree root. A path is a link only when the daemon call `paths_exist`
  finds it on disk.
- Right-click a URL: `open in browser` (the system browser) and
  `copy link`. Right-click a file path: `open in pane` (only inside the
  worktree), `open in editor` (`editor_command`), `reveal in finder`, and
  `copy path`.
- Drop Finder files on a terminal pane: Tomo types the shell-escaped
  absolute paths, separated by spaces, through `pane_send`. On macOS, wry
  gives the drop position in view points, not in physical pixels. The hit
  test divides it by the webview zoom only.
- Cmd-V with an image and no text on the clipboard: the app command
  `clipboard_image` saves the image as a PNG file in
  `$TMPDIR/tomo-paste` through `osascript`. Tomo then pastes the
  shell-escaped path. Claude Code, Codex, and other agents attach an image
  from a pasted path. A shell gets a plain path. Tomo does not send Ctrl-V,
  because only some agents read the clipboard on Ctrl-V, and a shell reads
  it as a quoted insert.

The pure parts are `findLinks`, `resolvePath`, and `candidatePaths` in `links.ts`, and
`shellEscape`, `dropText`, and the hit test in `fileDrop.ts`. The xterm link
provider and the Tauri drop listener are in `terminalHooks.ts`.

## Primitives

| Component | File | Base UI part |
|-----------|------|--------------|
| `Button`, `IconButton` | `button.tsx` | plain `<button>` plus `Tooltip` |
| `DropdownMenu*`, `MenuItems`, `AnchoredMenu` | `menu.tsx` | `Menu` |
| `ContextMenu*` | `context-menu.tsx` | `ContextMenu` |
| `Dialog*` | `dialog.tsx` | `Dialog` |
| `ConfirmDialog` | `confirm-dialog.tsx` | `Dialog` |
| `Popover*` | `popover.tsx` | `Popover` |
| `PreviewCard*` | `preview-card.tsx` | `PreviewCard` |
| `HoverCard` | `preview-card.tsx` | `PreviewCard` |
| `Tooltip`, `TooltipProvider` | `tooltip.tsx` | `Tooltip` |
| `Select` | `select.tsx` | `Select` |
| `Combobox` | `combobox.tsx` | `Autocomplete` |
| `Separator` | `separator.tsx` | `Separator` |
| `Skeleton`, `SkeletonRows` | `skeleton.tsx` | none |

`MenuItems` renders the declarative `MenuItem[]` shape that `menus.ts`
builds. Pass a function so the items are computed when the menu opens.
`AnchoredMenu` opens a menu at a point or next to an element; `MenuHost.tsx`
uses it for every `openMenu(e, items)` call from `contextMenu.ts` and puts
focus back where it was, a terminal included. It renders a zero-size hidden `Menu.Trigger` at the
anchor on purpose: Base UI registers a root menu's floating node through its
trigger, and a root without one closes itself (reason `sibling-open`) as soon
as a submenu opens.

## Tokens

`app/src/styles/tokens.css` holds every token, in the groups `DESIGN.md`
names: surfaces, text, borders, identity, semantic state, floating, type,
space, shape, look, and motion. Sofia Sans is the interface font of slab,
Geist the interface font of herdr, Sofia Sans Extra Condensed is the
display face, and Red Hat Mono is for terminal-adjacent text: branches,
paths, ids, commands, process rows, and shortcuts. Tomo bundles all four.
The look group holds the shape of the chrome: grounds, selection, heights,
rules, radii, and pane cards. The selection colors are `--select-bg` and
`--select-fg`. See "Looks" in [theming.md](theming.md#looks).
Semantic colors (`--working`, `--waiting`, `--danger`, `--success`) keep their
meaning everywhere.

Rows and cells are one unit, `--u` (28 px), or two, `--u2`. Text sits
`--inset` (14 px) in. Spacing inside a cell uses 4, 8, 12, 16, 24. A
radius is a token: 0 in slab, 5 to 10 px in herdr. Motion is 120 or
240 ms on one curve. `--traffic-inset` lives
in `layout.css`, not in `tokens.css`. Do not add a component token such as
`--sidebar-row-active-hover-background`. Write local CSS instead.

### Motion tokens

`tokens.css` holds one curve and two speeds. `--ease-in` and `--dur-hover`
stay as names for the same values, so older CSS still reads.

| Token | Value | Use |
|-------|-------|-----|
| `--ease-out` | `cubic-bezier(0.2, 0.8, 0.2, 1)` | every transition |
| `--ease-in` | the same curve | close |
| `--dur-fast` | 120 ms | hover, press, and small state changes |
| `--dur-hover` | 120 ms | background and color on hover, and a surface that closes |
| `--dur-open` | 240 ms | menus, popovers, dialogs, the selection block |
| `--press-scale` | 1 | nothing scales |
| `--hit-min` | 28 px | the smallest clickable area |

The focus ring is 2 px and lives in `base.css`.

Lists never jump. `app/src/useFlip.ts` checks the sidebar, the Home cards, and the Home
list after every render. An item that
moves slides from where it was. A new item opens from its top edge, and a removed
item (an archived worktree, a finished subagent) stays where it was and shuts,
in step with the items that slide to make or close its space. A new item that takes
the exact place of a removed item replaces it at once, so the two lines never
show on top of each other. It uses `--dur-open`
and `--ease-out`, and it stops while a drag runs. Home does not animate the render
where the scope, the view, the grouping, or the search mode changes, because that
render shows a different page and not the same list. The board has no motion, because
its columns scroll on their own axis.

The sidebar never pushes the row under the pointer. While the pointer moves
over the list, each row holds its place and takes its new data in place
(`heldList` in `app/src/sidebarList.ts`, `usePointerHold` in
`app/src/pointerHold.ts`). A space that is gone leaves, and a new space goes
to the end of its own list. The order catches up when the pointer leaves,
when it rests for 8 s, and for 1.2 s after a click or a key anywhere, so the
result of an action shows at once. The needs-you head and the machine heads
slide with the rows. A row keeps its height through a turn: an agent keeps
its line while it lives, and the ticker keeps to one line. The app renders
after the bundled faces load (`app/src/fonts.ts`), so no text lays out in a
fallback face and moves when the real face arrives. The splash covers the
wait, which ends after 600 ms at most.

`#sidebar-lab` (dev only, `app/src/dev/SidebarLab.tsx`) shows the sidebar
with a large fixture and has steps that the daemon would send, to measure
layout shift with a `PerformanceObserver` for `layout-shift`.

Under `prefers-reduced-motion: reduce` every duration is 0. The guard in `base.css` also stops every animation. No springs,
no bounce. `styles/interaction.css` applies the tokens.

### Glyph motion

The centre changes through glyph covers, and text that changes in place
decodes. The technique comes from ascii.rest (MIT, @bas3line): each cell of a
monospace grid gets a threshold from 0 to 1, a front passes every cell once,
and the cells in the band at the front show a glyph from a ramp that grows.

A cover (`glyphCover.ts`, `glyphCoverPlay.ts`) is a canvas that
`playCover` appends to its host for a moment: `position: absolute`, no
clicks, no layout. It hides the host behind the host's own background, then
opens along the front. The first frame is drawn before the browser paints,
so a pane that mounts with a cover never shows bare. Each frame writes one
cell-sized mask for the ground and copies edge glyphs from a pre-drawn
atlas. A full-screen cover at 2560×1440 px and 2× density holds 60 fps with
the GPU on; a warm frame takes 2 to 9 ms of script, and a cover takes 3 to
9 ms to set up.

A switch never draws a cover over blank ground. `LayoutStack` keeps the
layouts of the active tab and of the tabs seen just before it mounted (at
most eight panes, seen in the last 10 minutes), hidden in place at their full size and in a fixed order, so a switch
moves nothing in the DOM. A layer that shows again focuses its active pane. A switch to a kept tab only shows a layer that is already
drawn: no terminal is made again, nothing fits again, nothing replays. For
the transition, the old layout shows on top for a moment and a glyph mask
(`glyphMask.ts`, `glyphMaskPlay.ts`) takes it away over the new one. The
mask is a CSS gradient that the compositor draws, and a band of glyphs on
its own canvas rides the edge.

| Change | Motion | Speed |
|---|---|---|
| another worktree | the old layout is masked away by an iris from the centre | 420 ms |
| a new tab | the old layout is masked away by an iris from the click | 420 ms |
| another tab | the old layout is swept away toward the tab you go to | 360 ms |
| the palette | opens through an iris; closes into its centre | 340 ms, 240 ms |
| a toast | opens through an iris from its corner | 380 ms |
| the app opens | AppKit draws the mark at once; when the first snapshot loads, an aperture cover opens from the centre | 720 ms |
| another view | aperture cover: a hexagon that turns as it opens | 440 ms |
| a new split pane | halftone cover | 340 ms |
| the next tab after a close; a pane that falls asleep or wakes | silk cover: slow noise with a soft band | 460 ms |

A layout that is not kept yet gets the cover in place of the mask.

The sidebars slide. `--left-col` and `--right-col` are typed with
`@property`, so the shell grid moves them over `--dur-open`, and the
centre and the bottom strip follow on the same curve. Both sidebars stay
mounted while they are a rail or closed, so an opening one only shows; a
closing one stays visible for the length of the slide. Each keeps its open
width while its column moves, so its rows are clipped, not reflowed. A drag
of the boundary turns the slide off (`no-anim`) until the new width is set.
A right panel section opens and closes by its height, from the
`--collapsible-panel-height` that Base UI measures.
`coverPlan.ts` decides: it compares the last scene of the centre with the
next one. `useCovers` in the shell plays the plan.

`GlyphText` changes text in place. Scramble breaks the old letters up and
settles the new ones out of flickering glyphs (the worktree name, the view
title, the ticker). Hitsujun (筆順, stroke order) brushes each letter from
丶 丿 一 十 (the branch, a new tab's title, a toast's title). Every letter is
a box as wide as its final glyph from the first frame, so nothing around the
text moves; the boxes fold back into plain text at the end.

The ticker is the line of a working agent on its row: its last tool call,
from `AgentPresence.activity`. It is the one row line that keeps to one line
and clips, because it changes with every tool call and a line that wrapped
would move the whole sidebar each time. Its full text is its tooltip.

A cover paints at most 4.5 million device pixels, so a full-screen cover on
a dense display draws its glyphs a little softer and every frame stays one
raster.

Changing letters are hidden from assistive technology while they run; one
visually hidden copy says the final text. Under `prefers-reduced-motion:
reduce` no cover is drawn and text changes at once.

## States

- **Loading.** Use `Skeleton` or `SkeletonRows` from `components/ui` in the
  place where the content will be. Never a full-screen spinner and never a
  bare `loading…` line. Data that is already on screen stays on screen
  while it refreshes.
- **Empty.** Use `EmptyState` from `app/src/states.tsx`: one short sentence,
  an optional detail, at most one action. Home shows `No repositories yet.`,
  `No active worktrees.`, or `No worktrees match.` A Home section with
  nothing in it shows one quiet line, such as `No closed spaces.` The copy of
  the empty states lives in `emptyStates.ts`.
- **Error.** Show the error on the object that failed. A dialog shows
  `InlineError` above its buttons. A failed archive, restore, or Action run
  puts an `archive failed` problem line with the message on the worktree row
  in the sidebar and on Home, and `× archive failed` in the worktree header
  (`RowError`, `setRowError` in the store). A click dismisses it, and the
  next success clears it. A toast
  can also show, but never alone.

## Focus, hit targets, and scroll

- Every control shows a subtle accent ring on `:focus-visible`.
- The focused pane has an accent border and a 1 px accent halo. The other
  panes in a split have a quiet border and a dimmed title.
- An icon button, a text link, and a disclosure toggle get an invisible hit
  area of at least 24 px. The visual size stays compact. Resize handles are
  8 px wide.
- Lists scroll inside their panel with `overscroll-behavior: contain`. The
  page itself never scrolls. Home rows drop the branch and diff columns
  below 760 px, so Home has no horizontal scroll bar.

## Shell geometry

The shell is a 3 x 3 grid (`.app` in `styles/layout.css`):

```text
top-left      | top-middle              | top-right
left sidebar  | middle workspace        | right sidebar
bottom strip (three sections on the same columns)
```

- The top strip (`--title-h`) and the bottom strip (`--bottom-h`) have a
  fixed height. They are never draggable. Fullscreen keeps both.
- `.app` sets `--left-col` and `--right-col` to the column width that is on
  screen: 0, the rail width (48 px), or the open width. The top strip and
  the bottom strip align their sections to these properties.
- Top-left: the traffic-light safe area, the Tomo mark (click goes Home),
  and the left sidebar control. This region is never narrower than
  `--top-left-min` (144 px, 72 px in fullscreen). When the left column is
  a rail or 0, the traffic lights do not move and no workspace UI goes
  under them.
- Top-middle: for a worktree, `WorktreeHeader` (name, branch, state on the
  left; `topbar` Actions, the editor button (`Zed` from `editor_command`),
  the Finder button (`reveal_finder`), runtime, and the overflow menu on
  the right). The `+` menu sits after the
  last tab. For Home and the other global views, a short view title. Nothing else: metrics, daemon health, and Settings live in the bottom
  strip. The checkpoint banner stays at the top of the middle column.
- Top-right: only the inspector control.
- Zoom (Cmd `+`, `-`, `0`) shows `Zoom 110%` in the bottom status slot.

## Bottom strip

`app/src/shell/BottomStrip.tsx` fills the fixed bottom row. Its three
sections sit on the shell columns (`--left-col`, `--right-col`). A section
is never narrower than its content. The middle section starts with
`.bottom-items`: the `bottomItem` of each addon, in `builtins` order. On `main`, no
built-in addon has a `bottomItem`.

```text
?          + | ✓ Copied branch   FPS 60  CPU 12%  MEM 8.4G  GPU 3% | ⚙ ● 0.1.3
```

- Bottom-left: `?` runs `keyboard_shortcuts`. The `+` at the right edge of
  the section opens the dialog that adds a repo. In the open sidebar, `+` is
  a `RevealButton`: on hover or focus, the label `new repo` opens to the
  left over the empty space, and nothing beside it moves. In the minimal
  rail, `+` is an `IconButton` with the tooltip `New repo`. When the left
  sidebar is closed on screen, the section is gone. The strip reads the mode
  on screen from `shellLayout`, not the saved mode.
- Status slot: `StatusSlot` sits in the center between the addon items and the metrics.
- System metrics: `CPU 12%  MEM 8.4G  GPU 3%` from the daemon call
  `system_stats` and the `system_stats` event (every 5 s while a client is
  subscribed). GPU shows only when the machine reports it. Whole percents
  and one decimal for memory. CPU at 85 % and memory at 85 % of total use
  `--waiting`; 95 % uses `--hot`. Hover or click shows CPU, memory used of
  total, GPU and VRAM when present, the worktree with the most memory, and
  the daemon's own memory. Metrics hide while the daemon is disconnected.
  Each label and its number center on one line. The UI face and the mono
  face put their capitals at different heights, so `text-box: trim-both cap
  alphabetic` trims each label and each number to its cap height and
  baseline. The version and the `new repo` label use the same trim.
  `FPS` before the metrics counts the frames of the webview. A click stops
  or starts the count.
- Bottom-right: the gear opens Settings. It is an `IconButton` with a
  tooltip and the shortcut. Then come the health dot and the app version
  (`getVersion`, else the daemon version). The dot has a text label (`Daemon healthy`,
  `Daemon reconnecting`, `Daemon disconnected`). Hover shows the daemon
  summary. A click opens diagnostics. See [diagnostics.md](diagnostics.md).

`HoverPopover` (`app/src/shell/HoverPopover.tsx`) joins a `PreviewCard` and
a `Popover` on one trigger. The preview closes while the popover is open.
The pure rules (headline bucket, thresholds, metric formatting, health
labels, diagnostics merge) are in `app/src/shell/bottomModel.ts` with unit
tests.

On macOS the daemon reads GPU utilization from
`ioreg -r -d 1 -w 0 -c IOAccelerator` (`Device Utilization %`) outside the
state lock. VRAM shows only when the driver reports `vramUsedBytes` and
`vramFreeBytes`; Apple silicon has unified memory and shows no VRAM. On
other systems GPU and VRAM are absent.

## Sidebar modes

Each sidebar has three modes (`leftMode`, `rightMode` in UI state):

| Mode | Left | Right |
|------|------|-------|
| open | the flat list of spaces, 180 to 480 px | the right panel |
| minimal | 48 px rail: Home with the attention count in its name, one mark per worktree | one icon per right panel section |
| closed | column width 0 | column width 0 |

- The sidebar control, the shortcut, the View menu, and the palette run
  `toggle_left_sidebar` or `toggle_right_sidebar`: open, minimal, closed,
  open. The cycle starts from the mode on screen. The palette also has
  `left_sidebar_open`, `left_sidebar_minimal`, `left_sidebar_closed`, and
  the same three for the right.
- A worktree in the left rail is one status dot from the shared vocabulary:
  waiting (an agent needs input or a checkpoint is open), failed (an
  unresolved crash), else the agent state. The rail has the order of the
  sidebar, and a thin line separates its runs: needs you, the pinned spaces,
  and each machine. The
  accessible name says the state in words. The tooltip opens with no delay
  and shows the name, the branch, and the worktree signals, so a sweep over
  the rail reads at once.
- The right rail has one icon per section of the right panel, in panel
  order. A section with news has a small dot on its icon (`.rail-news`), in
  the colour of the news: Review while an agent waits, Git when a merge has
  conflicts, Pull request when it needs you (changes requested, checks
  failing) or is ready or merged, and Changed files while the tree has
  changes. Hover gives the line, such as `Changed files: 3 files changed`. A
  click opens the panel at that section and opens the section
  (`rightSection` in UI state).

## Right panel

The right panel is one column of sections, with no tabs. Each section has a
full-width head with a rule above it. Heads and content share one left
edge, 14 px in; nothing is indented. A head is bright and medium weight;
content is a step dimmer. The head keeps one value on the right, then the
chevron, which points right when the section is closed and down when it is
open. So a closed panel still says the diff, the pull request state, and
the counts.

| Section | Head value | Content |
|---------|------------|---------|
| Review | the Beacon | only while an agent asks for a review; see below |
| Git | `+148 −62`, or `clean` | branch, upstream (`origin ↑2`), changes (`6 files, 1 untracked`) as a label and value grid |
| Pull request | the review-state icon and the next step | title, `#412 ↗`, the review line, the checks line |
| Ports | the count | one row per port, then the forwards that nobody serves under a rule |
| Changed files | the count | status letter, name, dim folder, `+` and `−` counts |
| Processes | the count | flat rows; a child says `from claude` in grey; cpu and pid |
| Sessions | the count | the agent conversations that started in the worktree |

- Git, Pull request, Ports and Changed files start open. Processes and
  Sessions start closed. The panel remembers each section open or closed
  per person, not per space (`closedSections` in UI state).
- Pull request and Ports are addon sections (`inspectorSections`). They come
  after Git in `builtins` order. The rail and the panel read one table of
  id, label, and icon in `app/src/rail.ts`; `InspectorSection` in
  `sections.tsx` draws each head from it.
- The Pull request head says the next thing in the way, checked in order:
  the state, then approval, then CI: `draft`, `needs review`, `changes
  requested`, `checks running`, `2 checks failing`, `ready to merge`,
  `merged 2h ago`, `closed`. Hover gives the whole chain. It is one line and
  never wraps (`prHead` in `addons/github/model.ts`).
- A port row has the number in green, what serves it, and one action:
  `Open ↗`. A port of another machine says `on jimbo, forwarded` when its
  forward reaches this Mac; before that the action is Forward, then
  `connecting`. A forward whose port nobody serves says `Nothing listens on
  :3000 yet` under a rule, with Stop forward. The top bar popover (`Ports in
  Higashiura`) draws the same rows. Right-click a row for its menu.
- Changed files come from the daemon call `git_changes`, which the panel asks
  with `git_summary` every 10 seconds and whenever the line counts move. A
  click opens the diff of the file in a tab (see `docs/editor.md`). A right
  click gives the file menu.
- When an agent asks for a review (an attention item of kind `checkpoint`),
  Review opens on top and every other section closes. The person can open
  one again; that choice lasts for this review only, and their saved choices
  stay as they were. Review shows `claude asks for a review` and its age,
  the message, the line counts and `4 files, 1 seen`, then the changed files.
  A click on a file opens its diff and ticks it as seen. Under the files are
  a `Note for claude` field and three actions: Discard alone on the left in
  red, then Send note, then Accept, the only filled button. Send note types
  the note and Return into the agent's tab (`pane_send`). Accept and Discard
  both resolve the checkpoint (`checkpoint_resolve`); Discard leaves the
  files as they are, because the daemon has no call that drops an agent's
  changes.

## Resize and snapping

- Drag a boundary between a sidebar and the middle. The handle covers the
  body row only. It is 10 px wide over a 2 px line that shows on hover.
- The drag snaps: under 24 px is closed, under 114 px is minimal, above
  that the sidebar is open and resizes freely between 180 and 480 px.
- Minimal and closed keep the open width. Open again restores it. Modes
  and open widths persist in UI state and survive a restart.
- When the window is too narrow for a 400 px middle, the shell shows the
  right sidebar as minimal, then closed, then does the same to the left.
  The saved preference does not change, so a wider window brings the
  sidebars back.
- The pure rules (`snapSidebar`, `shellLayout`, `cycleSidebar`) are in
  `app/src/shell/sidebarMode.ts` with unit tests.

## Window chrome

- Empty space in the top strip is a drag region (`data-tauri-drag-region`
  on the strip, each region, the worktree header, and the view title).
  Buttons do not drag.
- `useWindowChrome` in `app/src/windowChrome.ts` sets `data-fullscreen` on
  the root in native fullscreen. The top-left region then drops the 84 px
  traffic-light inset. `useWindowWidth` gives the width for the narrow
  window rule.
- When the window gets focus back and nothing holds focus, the active pane
  of the active tab gets focus (`paneToRestore`). An open dialog, the
  palette, or a focused input keeps focus.

## CSS layout

```text
styles/
  index.css     imports, in order
  tokens.css    every token, in groups, light and dark
  base.css      reset, typography, selection, focus, status dots, motion guard
  ui.css        primitives, form controls, key caps
  layout.css    shell grid and geometry, top strip, worktree header, tabs, inspector, resize handles
  sidebar.css   left navigation and the minimal rails
  home.css      the Home sections, list rows, and board
  terminal.css  splits and panes
  ../WorktreeRow.css      the worktree row and its lines, beside Sidebar.tsx and WorktreeLines.tsx
  ../editor/editor.css    file tab bar, compare view, diff tab, image viewer, error body
  palette.css   command palette
  bottom.css    bottom strip, its previews and popovers, diagnostics
  interaction.css  motion, focus, hit targets, scroll, skeleton, empty and error states
  panel.css     the right panel, its rail dots, the ports popover, the terminal link tip and drop zone
```

### The two layers

- **Global** (`app/src/styles/`): the design language. Tokens for color,
  space, type, and motion; the status vocabulary (`.state`, the dot classes,
  the glyph tones); the resets; and every class that more than one component
  uses.
- **Feature** (a plain `.css` file beside the component): the layout and the
  local states that one surface owns. Class names carry a feature namespace:
  `.wt-*`, `.editor-*`, `.since-*`, `.rail-*`.
- **The rule:** if a change must reach the whole app, it is a token or a
  shared class. If a change reaches one surface, it is local CSS.

Tomo does not use CSS Modules. Plain CSS greps better, an agent can find the
rule from the class name, and collisions are manageable at this scale. Revisit
only if real collisions become a problem.

Feature CSS reads tokens. `app/src/WorktreeRow.css` writes no color, no
typeface, and no duration, so `[theme]` in `config.toml` stays the one theming
surface (see [theming.md](theming.md)). `Sidebar.test.tsx` fails if a row
loses a slot, or if that file holds a color, a typeface, or a duration.

`DESIGN.md` at the repository root holds the design language itself: brand
character, hierarchy, color, shape, type, density, motion, and how much
freedom a surface has.

## Torture page

Run the dev server and open `http://localhost:1420/#ui-torture`. The page
shows every primitive and every state, with menus at each viewport corner.
Use it when you change a shared primitive. It is not linked from the product
and is not in the production bundle.

## Tests

`app/src/components/ui/ui.test.tsx` runs in jsdom with Testing Library. It
covers menu open and close, keyboard navigation, submenus, disabled and
checked items, dialog focus return, popover dismissal, and the select.
Run `pnpm -C app test`.

## Manual checks before a release

Test the installed Tauri app, not only the browser:

- light and dark, small and large window
- menus near the right and bottom edges, nested submenus
- a dialog over a terminal, then Escape: the terminal has focus again
- a popover from the inspector
- Cmd+K, run a command, focus returns to the terminal
