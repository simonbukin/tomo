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
- Use `ConfirmDialog` for every confirmation. Pass `destructive` when the
  action removes something, such as Archive: its button is red. See
  [Confirms](#confirms).
- Use Popover for small anchored UI. Use Dialog only when the user must
  finish a task before they continue.

## Space rows and the hover card

A sidebar row says who at the left and the state at the right. Nothing is
nested under it. The rules are pure functions in `app/src/rowModel.ts`
(`rowState`, `placeLine`, `cardAgentLines`, `cardProblemLines`, `cardGit`).

Every sidebar line uses one grid: a 22 px lead column, the text, and a 44 px
state column, 12 px apart, 10 px in from the edge of the pill. The group
heads use the same grid. A row is at least 44 px tall:

1. The tile (22 px, radius 6): the first letter of the space on one of eight
   hues, a light letter on a dark tint (`--tile-1` to `--tile-8` in the herdr
   look). The tile is the only "who" mark. A space can show a Lucide icon in
   place of its letter, in the same colours: Icon… in its menu, or "Set the
   space icon" in the palette, opens a picker that searches all of Lucide.
   The letter is the first choice. The daemon keeps the icon by its Lucide
   name (`metadata.icon`, like `rocket`).
2. The name line: the name, then one small agent mark for each agent in the
   space, the main star, and the pin.
3. The place line (11 px): the repository in a quiet colour, then the branch
   in mono, cut with an ellipsis. A plain space shows its folder (`~/scratch`).
4. The state column: the glyph of the most urgent agent, and one word under
   it. A working agent says how long its turn has run (`4m`, yellow). The
   store keeps the start of each turn in `turnStarts`, because the daemon
   moves `updated_at_ms` on every report. A waiting agent says `waiting`
   (yellow), and a dead one says `exited` (red). A quiet space says its diff
   when it has changes (`+354 −51`, a large count as `+12k`), `done` for a
   turn that nobody saw, else its age (`1d`). The rows and the rail tiles
   draw again when the minute turns (`useEveryMinute`). The column is at
   least 44 px wide; a wider word widens it, then ends in an ellipsis.

There are no agent, subagent or app lines on the row. The hover card and the
right panel hold that detail. Row states:

- hover: the `•••` menu button takes the place of the glyph. The word stays.
- selected (the space on screen): the sidebar's one tint block slides to it
  in 160 ms (`useGlide`). Home slides the same way.
- pinned: a pin after the name.
- offline machine: a hollow tile, greyer text, and the offline glyph.
- rename in place: a double click on the name, F2, or `renameInPlace(id)`
  in `sidebarActions.ts` turns the name into a field in a violet frame.
  Return keeps the name, a click away keeps it, and Esc drops it. The field
  writes only a name that differs from the one it opened with.
  `renameInPlace` returns false when no shown row holds the space (the
  Inbox, a folded group, the rail, a hidden sidebar). Then Rename… asks
  with the Display name dialog.
- archived: greyer text, and the branch alone on the place line.
- failed operation: the reason takes the place line in red ("Archive
  failed: uncommitted changes"), the row gets a red tint, and the state
  column holds Retry. Retry runs an archive or a restore again. Another
  operation offers Dismiss. Esc on the row clears it. The data is
  `rowErrors` in the store.
- multi-select: see "The sidebar groups" below.

The hover card is the same for a row and a rail tile. It is 320 px wide,
with one line per fact and no section titles. A hairline splits the groups,
and a group with nothing in it does not show:

1. The tile, the name, the glyph and its word, then the branch (or the
   folder of a plain space) in mono.
2. A failed operation, a review ("claude asks for a review"), and a missing
   folder. Then one line per agent: its mark, its kind, its state in words
   in the state colour, and for how long.
3. The git line (`+148 −62 6 files`, ahead or behind at the right, or
   `clean, up to date`, or `clean, no upstream` for a branch that tracks
   nothing). One line per link group from the addons: the title
   and its facts, and the short text at the right (`#412`). A click opens the
   link, and a right click gives Open, Copy link, and Copy. The servers of the
   space show as port chips with `↗`.
A Home row and a Home board card keep their own dense layout: one line for a
row, two for a card. They show the same who (the tile and the agent logos),
the same state glyph (`WorktreeMark`), and the same branch as the sidebar row.
The sentence of a state is in the tooltip.

Session ids, kill, and subagents are in the right panel.

A Home card and a Home list row keep their own layout. Their agent,
subagent, and app lines come from `WorktreeLines`, and their links from
`WorktreeLinks`.

## The sidebar groups

The sidebar has one destination, Home, and then the spaces in groups. There
is no Activity, Agents, Apps, or Reviews page. From the top (`sidebarList`
in `app/src/sidebarList.ts`):

1. **Home**: a 32 px head row. At the right it counts the things that are
   new since the person last left Home (`3 new`).
2. **The view line** (`SidebarBar` in `app/src/SidebarBar.tsx`): the view
   button, then Filter and Display. See "Sidebar views".
3. **Inbox**, when a space needs the person.
4. **Pinned**, the pinned spaces from any machine.
5. One group per machine: **This Mac**, then each other machine by name.
   Display can group by repo, agent state or tag instead, or not at all.

Each group has the same head: a chevron, the label, and one value at the
right. A click on the head folds the group. The rows close in 160 ms with
`--ease-in` and open in 200 ms with `--ease-out`. The folds persist in
`foldedGroups` in UI state (`inbox`, `pinned`, or `machine:<name>`). A right
click on a head gives the sort, `show hidden repos`, `add repository…`, and
`refresh`. Each space shows once.

- **Machine heads** follow the five machine states. Connected is the name
  and a green dot; the hover says `connected, 11 ms`. A slow line also shows
  its round trip in yellow. Connecting is the blue Firefly and the word.
  `needs login` and `needs update` are a yellow dot and the word, with the
  fix as a link: Log in opens a tab with `ssh <target>`, and Update opens a
  tab with `tomo machine update <name>`. Both run in a space on this Mac.
  Unreachable is a red dot and the word. On hover the count gives its place
  to `+` (new space on that machine). A connected machine with no open space
  shows one line: "No spaces on jimbo yet. New space". The context menu of a
  machine head dials or removes the machine.
- **Inbox.** It holds each space that needs the person (`needsYou` in
  `app/src/needsYou.ts`):
  - an agent or subagent that waits now. This always counts, also in a
    closed space.
  - a dead agent that nobody saw, only in an open space.
  - a crash or a checkpoint that nobody viewed or resolved, only in an open
    space.

  An open space has tabs. The space on screen counts as open while its first
  tab starts. Waiting comes first, then crashes, then reviews. In each kind
  the longest wait comes first, so a new item does not push the others
  down. A waiting agent waits from the time of its open `waiting` item.
  An Inbox row is one line: the tile, the name, and the glyph. The tooltip
  of the glyph says why (`needReason`): "claude has a question", "claude
  asks for a review", "claude exited". A space in the Inbox does not show
  again in its group. The Inbox leaves when it is empty.
- **Dismiss.** On hover, the glyph of an Inbox row with no waiting agent
  becomes `×`, and its context menu has `dismiss`. `Clear` shows in the head
  on hover. A dismiss resolves the checkpoints of the space
  (`checkpoint_resolve`), marks its crashes as viewed (`attention_view`),
  and marks its dead agents as seen (`agent_seen`). It never stops a
  process. An agent that waits leaves the Inbox when the person answers it.
- **Jump.** `next_needs_you` (`mod+j`) opens the next space of the Inbox and
  focuses the agent that waits, else the dead agent that nobody saw. The
  focus marks that agent as seen, so its space leaves the Inbox. After the
  last space, the jump goes back to the first. The palette has it as "Next
  space that needs you".
- **Dock badge.** The app shows the count of the Inbox on its dock icon, and
  clears it at 0. The badge, `mod+j`, and the rail read the same list.
- **Multi-select.** ⌘-click toggles a row and ⇧-click selects a range. A
  selected row gets the accent tint and a ring. While a selection exists,
  every state column holds a check box, so no row shifts. A bar rises at the
  foot of the sidebar: `3 selected`, `Tag…`, `Archive…`, and `×`. Esc clears
  the selection. A right click on a selected row opens the bulk menu.

## Home

Home answers "where was I" and "which spaces are these". The global views
are `home`, `worktree`, and `settings`, and the views of addons. Activity,
Agents, and Apps are not views: their data shows on Home, on the rows, and
in the palette. A saved `view` that is not a view now opens Home.

Home is built around filtering (`app/src/Home.tsx`). From the top:

1. **The bar.** The views on the left, each with its count, then `+`.
   Search, Filter, and Display on the right.
2. **The chip row**, when a chip or a search is on. Each chip, then `+`,
   then `9 of 23`, `Clear`, and `Save as view` when the chips or the
   display differ from the selected view.
3. **The overview**, only on the All view with no chip and no search:
   "Since you left" beside the sections of addons, such as "Pull requests
   for you".
4. **The spaces**, as a list or a board.
5. **Reopen**, on the All view: the six most recently used closed spaces.

### Views

A view is a saved filter. `All` and `Needs you` are built in. Needs you is
"Agent state is waiting, exited", like the needs-you group of the sidebar.
`Save as view` and `+` keep the chips, the grouping, the order, and the
properties, and add a tab. The name is edited in place:
Return keeps it, Escape drops it. Double-click a saved tab to rename it.
Right-click it to rename or delete it. The selected tab slides (160 ms).
A view tab counts the spaces that its chips leave, before a search.

The views live in `ui.home` and pass `sanitizeHome` in `uiState.ts`. The
repo or tag page of the old Home loads as a saved view with no name; its
tab is named after its one value (`tomo`, `#sidebar`, `On jimbo`). The old
filters load as chips.

### Filter

`F` or the Filter button opens the field list: Agent state, Agent, Repo,
Tag, Machine, Pull request, Branch, Last active, and Archived. Typed text
finds fields and values together: `wai` finds `Agent state › waiting`. A
field shows its values with a checkbox and a live count: how many spaces
the value would leave, given the other chips. Space or Return toggles the
highlighted value. Backspace in an empty field goes back to the fields.
`Switch to is not` turns the chip over.

A chip reads as a sentence: field, `is` or `is not`, values, `×`. The
field and the values open the values; the verb flips; `×` removes the
chip. Values in one chip are any of. Different chips must all match. An
archived space shows only with Show archived on, or with a chip on
Archived. The rules are pure functions in `app/src/homeQuery.ts`
(`valuesOf`, `filterSpaces`, `valueCounts`, `findInFilter`) with unit
tests. The pull request of a space comes from its links, so the GitHub
addon supplies it.

### Display

Layout (List or Board), Grouping (Agent state, Repo, Tag, Machine, or none),
Ordering (Last active, Created, Name), the toggles Show archived, Show main
worktrees, and Show empty groups, then the properties: Repo, Branch, Agents,
PR, Tags, Machine, Last active, Town, Ticket, and Diff. A property is a
fixed column of a row (`listColumns` in `app/src/homeScope.ts`); the repo
sits quietly after the name.

### List and board

A row is one line, 40 px: the state glyph, the tile, the name, then one
column for each property that shows. A group head has a chevron, the glyph
of its state, the name, and the count. A click folds the group with an
eased motion; the folds stay in `ui.home.collapsed`.

The board has one column for each group. A card shows the same who, state
glyph, and branch as a sidebar row. Grouped by tag, a drag of a card to
another column moves its tag: the source tag goes, the target tag comes.
A drop on `no tag` only removes the source tag. A space with two tags has a
card in each column. A dragged card lifts with no tilt, and the column it
will land in lights up.

### Keys

When no field has the focus: `/` search, `F` filter, `J` and `K` move down
and up the rows, `X` selects the row, Return opens it, `⇧F` clears the chips
and the search, `1` to `9` switch views, and Escape clears the selection.
Cmd-click and Shift-click select too. While spaces are selected, the state
column shows a checkbox, and a bar at the foot says `3 selected` with
`Tag…`, `Archive…`, and `×`. Right-click a selected row for the rest.

### Since you left

The overview card lists what needs you and what ended without you: waiting
agents, open checkpoints, crashes, finished turns, and agents that died
unseen. The worst comes first: needs you, failed, finished. Then come the
news after the mark, the newest first: the events whose kind view has
`since: true` (`hook_failed`, `action_crashed`, `pr_merged`), and the lines
of the `homeSince` addon slot. The head says how long you were away
(`2h 14m ago`) and the counts (`1 need you`, `3 new`). Five lines show,
then `Show N more`. A click goes to the pane, the space, the address, or a
section of Home.

The mark of the summary is `homeSeenMs` in UI state. Tomo sets it when the
person leaves Home (`setUi` changes `view` from `home`) and when the window
loses focus. A filter or a search inside Home hides the overview and does
not move the mark. While Home shows, the mark stays the same, so a line does
not leave while a person reads it. When the window gets focus back after
60 s or more, the summary starts from the moment that it lost focus. With
no mark yet, the summary looks back 12 h. The pure rules are in
`app/src/sinceYouLeft.ts` with unit tests.

The palette keeps `Since you left` (the command `activity`) and
`Pull requests to review` (`reviews`). Each opens the All view of Home at
its section. `tomo activity` prints the events, and the palette search
finds an activity detail.

The store loads 200 events with `activity_list` when Home opens, prepends
`activity_added` events, and keeps at most 500 in memory. Every daemon call
fails soft: an empty list, no toast.

## New space and New worktree

New space has no dialog. ⌘N opens a space at once, with one terminal in the
home folder of the machine you look at (`newSpace` in
`app/src/spaceOpeners.ts`). The space takes the name of the folder its first
terminal is in and follows it until you rename it. See
[data-model.md](data-model.md). Reopening a closed space is on Home and in
the palette. Importing an agent session is a palette command.

New worktree… is the one dialog, because it needs input first. The
repository is a small picker in the title row, filled with the repository
you are in. The branch field is the `Combobox` primitive, not a plain input.
It lists the branches of the repository from the daemon call `branch_list`,
newest commit first. Typing filters the list, and text that matches nothing
stays in the box, so a branch name from a pull request works with one paste.

A chip inside the field says what Create does (`branchPlan` in
`app/src/createWorktree.ts`):

- `new`: no branch has the name. `from main` shows under the field. The ref
  in it is where the new branch starts.
- `tracks origin`: the branch exists on the remote. A remote-only branch
  starts from `<remote>/<name>`.
- `local`: a local branch with no upstream. Create checks it out.

An empty box is valid when an addon names worktrees: the placeholder shows
the branch the daemon will make, `branch_prefix` plus the worktree name (see
[data-model.md](data-model.md)). The dialog offers no town: an addon rolls
it on Create. Location and Tags fold under one line. Cancel is quiet and
Create is the primary button, on the right. Keyboard: type, arrow to a
branch, Enter creates. Enter with nothing highlighted creates from the text
in the box.

Add a repository has two tabs, Folder on this Mac and Clone a URL, with one
field each. A clone goes next to the repositories Tomo has, else into
`~/code`. Add stays off until the text can work. An error from git shows
under the field, and says what is wrong and what to do (`repoError`).

## Confirms

`ConfirmDialog` is the one confirmation. The title is the action and the
name, as a question: `Archive Nanae?`. The body says what goes and what
stays, with the one fact that can change your mind. Text in backticks shows
in mono. Cancel is quiet, and the action sits last on the right. A
destructive action is red, and focus starts on Cancel, so Return never
presses a red button.

## Copy prompt

When an agent can do the job, the UI shows the exact prompt and one Copy
prompt button (`CopyPrompt` in `components/ui`). It never picks the agent or
opens a tab. Settings uses it on Keyboard, Machines, Integrations and Config
file, and Diagnostics on a failed hook.

## Sidebar views

The sidebar uses the same parts as Home, sized for its width. The state is
`sidebar` in UI state (`SidebarDisplay`); the order is still `sidebarSort`.

- **The view button** names what the sidebar shows. An unchanged view shows
  its own name: All spaces, Working, By repo, By state, or a saved view. A
  changed one is named after its filter values (`Claude, tomo`) or its
  grouping (`All spaces by repo`), with an accent dot. Its menu lists every
  view with its count of open spaces, and `Save as view` while the display
  differs from its view. A right click deletes a saved view. A view with no
  order of its own keeps the person's order.
- **Filter** is Home's filter menu on the open spaces. There is no chip row:
  the filter button shows how many values it uses, and the menu ends with
  `Clear filters`. The filter applies to the Inbox and Pinned too.
- **Display**: Group by (Machine, Repo, State, Tag, None) and Order by
  (Manual, Name, Last active, Created) as segmented controls; the switches
  Main branches, Inbox on top and Pinned on top; and the row properties
  Repo, Branch, Agents and Status. Off, Inbox on top and Pinned on top leave
  those spaces in their own sections.
- **Nothing moves under the pointer.** While the pointer is on the sidebar,
  every space keeps its place and its section (`heldList`). A click in the
  sidebar, such as opening a space, keeps the hold; a click elsewhere or a
  key lets the list follow the store for 1.2 s. Last active counts agent
  work and the lines the person sends, never a visit (see `last_active_ms`
  in [data-model.md](data-model.md)), so opening a space never moves it.

## Sidebar order, appearance, and terminal keys

- The main worktree of a repo shows a star. On Home it sorts first in its
  group. The sidebar sorts it with the other spaces.
- A space row is two lines and at least 44 px tall. See "Space rows and the
  hover card". The row menu shows on hover, in the state column.
- Display and the head menu order the spaces of each section by name,
  recent, created, attention, or manual. The pinned spaces sort the same
  way; in the manual sort they keep the order of `pinned`.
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
- The Settings view (⌘,, the bottom strip button, or `Settings` in the
  palette) edits `config.toml` through `config_set`: the look, the themes,
  the accent, notifications, keybindings, machines and the editor. The rest
  of `config.toml` shows read-only and changes by asking an agent. Only the
  zoom lives in UI state. See [theming.md](theming.md#settings-view).
- Shift+Enter in a terminal sends ESC CR instead of a bare CR, so Claude
  Code, Codex, and Pi insert a newline. The mapping is `keyOverride` in
  `appearance.ts`, with a unit test.

## Tabs and panes

- One tab holds one pane. There are no splits, no pane header, no pane
  zoom, and no drag to split. The daemon still keeps a layout tree per
  tab; the client shows one leaf of it (`shownPane` in `layoutModel.ts`:
  the focused leaf, or the first one).
- The tabs sit in the space's head row (see Shell geometry). A tab is a
  28 px pill with radius 7: an icon, the label, and one 16 px slot at the
  end. The icon is the real agent mark, the terminal mark `>_`, the file
  mark of an editor tab, or a globe for a web view.
- The slot holds one mark, in the sidebar's order: the Beacon (an agent
  waits), the red dot (it exited or stopped with an error; the tooltip
  says `Exited 1, 2m ago`), the Firefly (working), the green dot (done and
  not seen yet), the port in green (`:5173`, from the addons' app lines),
  or the unsaved dot. On hover the close button takes the slot, so the tab
  never grows. `tabMark` in `app/src/tabModel.ts` picks the mark.
- The active tab is a block that slides to the next tab in 160 ms
  (`useGlide`).
- The strip scrolls sideways when the tabs do not fit. An edge that hides
  tabs fades out. On hover an arrow sits in each faded edge; a click
  brings the next cut tab fully into view (`scrollStep`). The active tab
  scrolls into view when it changes. A vertical wheel scrolls the strip
  too.
- The `+` stays at the end of the tabs. It is an `IconButton` with the
  tooltip "New tab" and `⌘T`. A click, Return or Space starts the last
  pick again (`ui.newTabPick`, a terminal at first). Rest on it for 150 ms
  and a list opens under it: Claude Code `1`, Codex `2`, OpenCode `3`,
  Pi `4`, a rule, then Terminal `T`. A list that opens on a rest does not
  take focus, so typing in a terminal goes on. The list takes focus when
  the pointer comes into it, or when ArrowDown on the focused `+` opens
  it. A number key or `T` picks only while focus is in the list
  (`pickByKey`). Escape or moving away closes it, and focus goes back to
  what had it before the list opened. The last pick has the light ground.
  The list is `newTabItems` in `app/src/menus.ts`, the same list as the
  New submenu of a space.
- Double-click a tab to rename it in place. Return keeps the name, Escape
  drops it, and a click away keeps it.
- Drag a tab to reorder it. The tab lifts (no tilt), the other tabs slide,
  and a 2 px accent line shows where it lands. The strip changes at once,
  then the `tabs_changed` snapshot from `tab_move` wins. The order
  persists.
- Pin a tab with `pin tab` in its menu or in the palette (`tab_pin`,
  `tomo tab pin`). The daemon stores the pin. A pinned tab is one 28 px
  square at the left of the strip: its icon and a small state mark, with
  no title and no close button. A rule follows the last pinned tab. The
  title is in the tooltip, and a rename opens a dialog.
- Pinned tabs always come before unpinned tabs. A drag or `move left`
  and `move right` never pin or unpin: the tab stays inside its own group,
  and the daemon clamps the position to that group. A new pin goes to the
  end of the pinned tabs; an unpin goes to the start of the unpinned tabs.
- A tab that a pane-mode hook opened is `working` while the hook command
  runs and has the red dot when it exits with a code other than 0. A plain
  shell has no mark. The hook script prints a
  private OSC (`ESC ] 7771 ; tomo-hook-exit=<code> BEL`) that the daemon
  reads into `hook_exit_code` on the pane. It is memory only, so the hook
  mark goes away after a daemon restart.
- `next_tab` and `prev_tab` include pinned tabs, in strip order. A pinned tab closes with the same confirmation as other tabs.
- A pane carries at most one bar, the pane bar (`PaneBar.tsx`). It sits
  at the foot of a terminal tab and at the top of a file tab. From left to
  right: an optional `Close`, an icon, the state word in its colour and a
  detail, then at most two actions. The main action is filled and sits
  rightmost. The bar is neutral by default, yellow when it waits on you,
  and red when the line is gone. `paneLife` in `paneBarModel.ts` picks the
  one bar from the pane's state, most urgent first: a remote line that is
  down, a review request, waking, asleep, crashed, exited, then restored
  or resumed.
- A pane whose agent sleeps shows `SleepView`: the saved terminal in a
  read-only xterm, dimmed a little, over the bar `Asleep  press any key to
  wake claude` with a `Transcript` link. Scroll, select, copy, and Cmd-K
  terminal search work. A key or a click (not a drag) calls `pane_wake`;
  the key is not sent. App shortcuts and Cmd chords still work. While the
  agent resumes, the bar turns blue (`Waking claude  same session` and the
  seconds). A key pressed while it wakes goes nowhere, and the bar says so.
  `Transcript` opens the agent's session file. The tab menu has a
  `keep awake` check and `sleep now`; a kept-awake tab shows a small sun
  where the zzz would go. In Cmd-K, a sleeping agent shows as
  `wake Claude · <worktree>`.
- When an agent or the pane's process ends, the output dims and the bar
  says `Exited 12m ago` with `Close`, `New session`, and `Resume`. A crash
  (an agent that died, or an exit by a signal) says `Crashed 2m ago` in red
  with the signal, `Copy log`, and `Resume`. A plain shell offers `Restart`.
  `Resume`, `New session`, and `Restart` start the new process in the same
  tab and close the old pane. The tab shows the red dot.
- A review request shows as a yellow bar at the foot of the agent's pane:
  `claude asks for a review` and its age, the message on a second line,
  `Open app` and `Resolve`. A request that names no pane goes to the pane
  on screen in its space.
- After a daemon restart, a blue one-line bar says `Resumed after a
  restart` or `Restored`, and a rule in the output marks where the old run
  ends. The bar and the tab's blue dot go on the first key, on `×`, or
  10 s after the pane came back.
- When the daemon link is lost, every pane dims and takes no keys, so
  nothing typed is lost. When the machine of a remote space drops, its
  panes do the same, and the bar names the machine: `jimbo is unreachable`
  in red, with the blue `reconnecting`.
- A space whose first tab is still on its way shows an empty pane card.
- An editor pane keeps its buffer, its undo history, and its scroll when
  the tab switches away. The legend and the tab show `●`
  before the file name while the buffer has edits. See [editor.md](editor.md).
- Rest the pointer on a background terminal tab to see the last lines of
  its output (`pane_tail`, plain text, no terminal rendering).
- Home board: see "List and board" under Home.

Keyboard parity (palette group `Tabs`, defaults in
[data-model.md](data-model.md)): `move_tab_left` and `move_tab_right`.

The torture page (`#ui-torture`) has a tab strip on local state, to try a
tab drag. The terminal lab (`#terminal-lab`) draws one pane for each state
of the pane bar with `window.lab.grid()`.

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
look, it waits 1.5 s first, so the done mark is visible. A sidebar row grows one 20px line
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
| `CopyPrompt` | `copy-prompt.tsx` | none |
| `Segmented` | `segmented.tsx` | none |
| `Switch` | `switch.tsx` | `Switch` |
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

The focus ring is 2 px and lives in `base.css`. The town reveal keeps its own
`--dur-reveal` in `addons/towns/towns.css`, because one addon uses it.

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

### Sand moves

Only the pane moves, and only for six changes. The sidebar and the tab strip
change at once; everything outside the moving region is in its new state on
the first frame. Every other change of the centre cuts straight over.

A move is sand. The old and the new picture of the region are cut into cells
of 2 CSS px. A cell that does not change stays still. A changed cell of one
flat colour turns over in place when a front reaches it. A changed cell with
an edge or a letter in it is a grain: it carries its own piece of the
picture and flies to a cell that the new picture needs, in reading order, so
text moves as text. The first frame is the old picture exactly and the last
frame is the new one exactly.

| Change | Region | Motion | Speed |
|---|---|---|---|
| another tab | the terminal | drift: grains arc into the new text, from the edge under the tab | 620 ms |
| another space | the terminal | drift, from the edge beside the row | 700 ms |
| a closed tab | the terminal | drain into the tab's spot, then the next tab settles in | 660 ms |
| a closed space | the terminal | drain into the row; the view behind shows through | 720 ms |
| the app opens | the terminal | the boot mark fades; the text settles in along the aperture | 280 ms, 720 ms |
| the palette opens | the palette | the window dims; the palette streams out of its search field | 440 ms |

The palette closes with a 120 ms fade. A toast still opens through its glyph
iris (`glyphMaskPlay.ts`).

`motion/movePlan.ts` decides: it compares the last scene of the centre with
the next one. `useMoves` listens to the store, so it reads the old terminal
before React draws the change. Each terminal keeps its WebGL drawing buffer
(`new WebglAddon(true)`), so its picture can be read at any time.
`motion/sandLayer.ts` holds the old picture on screen, waits two frames for
the new terminal to draw, then plays the move on one transparent canvas over
the window, so a draining grain can fly over the tab strip or the sidebar.
At the end the canvas fades out over the live pane in 110 ms. A region with
no terminal next, like an editor or Home, lets the live view show through as
the old picture leaves. The palette is DOM, so `motion/rasterize.ts` draws
its boxes, text and icons into a canvas first. A move that starts while
another runs starts from the frame on screen.

`LayoutStack` keeps the layouts of the active tab and of the tabs seen just
before it mounted (at most eight panes, seen in the last 10 minutes), hidden
in place at their full size and in a fixed order, so a switch moves nothing
in the DOM. A layer that shows again focuses its active pane. A switch to a
kept tab only shows a layer that is already drawn: no terminal is made
again, nothing fits again, nothing replays.

The sidebars slide. `--left-col` and `--right-col` are typed with
`@property`, so the shell grid moves them over `--dur-open`, and the
centre and the bottom strip follow on the same curve. Both sidebars stay
mounted while they are a rail or closed, so an opening one only shows; a
closing one stays visible for the length of the slide. Each keeps its open
width while its column moves, so its rows are clipped, not reflowed. A drag
of the boundary turns the slide off (`no-anim`) until the new width is set.
A right panel section opens and closes by its height, from the
`--collapsible-panel-height` that Base UI measures.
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
  A space whose name is being worked out keeps its name and gets a ring
  that turns around its avatar (see [autoname.md](autoname.md)).
- **Empty.** Use `EmptyState` from `app/src/states.tsx`: one short sentence,
  an optional detail, at most one action. Home shows `No repositories yet.`,
  `No active spaces.`, or `No spaces match.` A Home section with nothing in
  it shows one quiet line, such as `No pull requests need you.` The choice of
  the empty state lives in `emptyStates.ts`.
- **Error.** Show the error on the object that failed. A dialog shows
  `InlineError` above its buttons. A failed archive, restore, or Action run
  puts the reason on the worktree row in the sidebar and on Home, under the
  name: `Archive failed: uncommitted changes` in red, with `Retry`
  (`RowErrorLine` in `RowError.tsx`, `rowErrorText`, `setRowError` in the
  store). Retry or Escape clears it, and the next success clears it. A
  failed archive or restore never also shows a toast.

## Focus, hit targets, and scroll

- Every control shows a subtle accent ring on `:focus-visible`.
- The focused pane has an accent border and a 1 px accent halo.
- An icon button, a text link, and a disclosure toggle get an invisible hit
  area of at least 24 px. The visual size stays compact. Resize handles are
  8 px wide.
- Lists scroll inside their panel with `overscroll-behavior: contain`. The
  page itself never scrolls. Home rows drop the branch, tag, PR, and diff columns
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
- Top-middle: for a space, `WorktreeHeader` is one row above the pane, 52 px
  in the herdr look: the space tile, the name (500; the branch is its
  tooltip), `on jimbo` for a space on another machine (its tooltip says
  how the machine stands), a 1 px rule, the tabs with the `+` at their
  end, then the `topbar` Actions, the editor button (`Zed ↗`), the Finder
  button (`Finder ↗`, only for a space on this Mac), addon marks, `•••`
  and the right panel control. There is no second row. Nothing moves when
  tabs are added: the tabs scroll inside their own box.
- When the sidebar is hidden or the head is narrower than 760 px, the
  traffic lights move into the head and the buttons fold into `•••`
  (`foldedMenu` in `app/src/headModel.ts`). Each addon lists its folded
  buttons with `topbar.folded`. The usual overflow items follow, without
  the ones a folded button already lists.
- Every top bar button keeps one 11 px slot on its right (`ActionSlot`):
  `↗` when it opens outside Tomo, the terminal mark when an Action runs in a
  tab, a green dot while that tab runs, the Firefly while it starts, and a
  red dot when it stopped with an error. A right-click opens the Action's
  menu. A failed one leads with what happened: `Test exited 1, 2m ago`,
  then `Show output`, `Run again` and `Edit in tomo.toml`. Edit opens the
  file the Actions came from. When the worktree has no file of its own,
  that is the repository's file in the main worktree, and the item says
  `repository`.
- Home's head is `Home` and a `+` that opens the New menu. The other
  global views show a short title. Metrics, daemon health, and Settings
  live in the bottom strip. The checkpoint banner stays at the top of the
  middle column.
- Zoom (Cmd `+`, `-`, `0`) shows `Zoom 110%` in the bottom status slot.

## Bottom strip

`app/src/shell/BottomStrip.tsx` fills the fixed bottom row, 34 px in the
herdr look. Its left part is as wide as the sidebar column. A part is never
narrower than its content.

```text
+            ?  ⚙ | ✓ Archived Nanae        FPS 120  CPU 9%  MEM 22.4G  GPU 4% | 0.1.0
```

- Left part: `+` opens the New menu: `New space` (⌘N), `New worktree…`
  (⇧⌘N), a rule, `Add machine…`. Home's head opens the same menu
  (`app/src/shell/newMenuItems.ts`). Then `?` runs `keyboard_shortcuts`
  and the gear opens Settings. The part stays when the sidebar is a rail
  or closed.
- Status line: `StatusSlot` sits at the left end of the rest of the bar.
  Quiet success shows there: `✓ Archived Nanae`, with a green check. It
  fades after 4 s.
- Addon items: the `bottomItem` of each addon, in `builtins` order, before
  the metrics.
- System metrics: `CPU 12%  MEM 8.4G  GPU 3%` from the daemon call
  `system_stats` and the `system_stats` event (every 5 s while a client is
  subscribed). GPU shows only when the machine reports it. Whole percents
  and one decimal for memory. CPU at 85 % and memory at 85 % of total use
  `--waiting`; 95 % uses `--hot`. Hover or click shows CPU, memory used of
  total, GPU and VRAM when present, the worktree with the most memory, and
  the daemon's own memory. Each label and its number center on one line.
  The UI face and the mono face put their capitals at different heights,
  so `text-box: trim-both cap alphabetic` trims each label and each number
  to its cap height and baseline. `FPS` before the metrics counts the
  frames of the webview. A click stops or starts the count.
- Version: the app version (`getVersion`, else the daemon version). Hover
  shows the daemon summary. A click opens diagnostics. See
  [diagnostics.md](diagnostics.md).
- Daemon lost: this is the only time the bar takes a colour (a red tint).
  After the 4 s grace, the status line and the metrics give way to a red dot
  with `Daemon not responding` and the blue ring with `reconnecting`. Tomo
  retries by itself. A `Try again` button shows only after a minute of
  failed tries; it starts the daemon (`daemon_start`). When the daemon is
  back, `reconnecting` scrambles to `connected` in the same place, then
  fades. There is no toast. The pure rules are `stepLine`, `daemonLine` and
  `nextLineChange` in `app/src/shell/daemonHealth.ts`.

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
| minimal | 48 px rail: Home, then a 22 px tile per space | one icon per right panel section |
| closed | column width 0 | column width 0 |

- The sidebar control, the shortcut, the View menu, and the palette run
  `toggle_left_sidebar` or `toggle_right_sidebar`: open, minimal, closed,
  open. The cycle starts from the mode on screen. The palette also has
  `left_sidebar_open`, `left_sidebar_minimal`, `left_sidebar_closed`, and
  the same three for the right.
- A space in the left rail is its tile. The state of its most urgent agent
  is a badge on the corner of the tile, in the colours of the sidebar. An
  idle space has no badge, so a quiet rail is quiet. The rail has the order
  of the sidebar, and a thin line separates its runs: the Inbox, the pinned
  spaces, and each machine. When there is another machine, the dot of each
  machine sits above its run. The accessible name says the state in words.
  The hover card is the same card as on a sidebar row.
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
  click gives the file menu. A space in a subfolder of a repository lists
  only its own files, with paths from its folder. A folder outside git says
  `Not a git folder`.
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
- The drag snaps: under 14 px is closed, under 90 px (half the minimum
  width) is minimal, above that the sidebar is open and resizes freely
  between 180 and 480 px. In the open range the column follows the edge.
  Past it, the column holds still and a ghost shows the mode that a release
  lands in: a tinted box as wide as the rail, or nothing for closed, with a
  line at the edge (`dragPreview`).
- Minimal and closed keep the open width. Open again restores it. Modes
  and open widths persist in UI state and survive a restart.
- When the window is too narrow for a 400 px middle, the shell shows the
  right sidebar as minimal, then closed, then does the same to the left.
  The saved preference does not change, so a wider window brings the
  sidebars back.
- The pure rules (`snapSidebar`, `dragPreview`, `shellLayout`, `cycleSidebar`) are in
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
  layout.css    shell grid and geometry, top strip, the space's head, tabs, inspector, resize handles
  sidebar.css   left navigation and the minimal rails
  home.css      the Home sections, list rows, and board
  terminal.css  the pane and its bar
  ../WorktreeRow.css      the worktree row and its lines, beside Sidebar.tsx and WorktreeLines.tsx
  ../editor/editor.css    file tab bar, compare view, diff tab, image viewer, error body
  palette.css   command palette
  towns.css     Japan map (in addons/towns)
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
  `.wt-*`, `.towns-*`, `.editor-*`, `.since-*`, `.rail-*`.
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
