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

The inspector section `links` shows the same list, and adds for each link
why the worktree has it, such as the branch that it came from.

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
- The `+` stays at the end of the tabs. A click starts the last pick
  again (`ui.newTabPick`, a terminal at first). Rest on it for 150 ms and
  a list opens under it: Claude Code `1`, Codex `2`, OpenCode `3`, Pi `4`,
  a rule, then Terminal `T`. A number key or `T` picks while the list is
  open. The pointer can travel into the list. Escape or moving away closes
  it. The last pick has the light ground. The list is in
  `app/src/agentRoster.ts`.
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
  after 10 s.
- When the daemon link is lost, every pane dims and takes no keys, so
  nothing typed is lost. When the machine of a remote space drops, its
  panes do the same, and the bar names the machine: `jimbo is unreachable`
  in red, with the blue `reconnecting`.
- A space whose first tab is still on its way shows an empty pane card
  that opens with the aperture cover. A new tab opens with the aperture
  cover too.
- An editor pane keeps its buffer, its undo history, and its scroll when
  the tab switches away. The legend and the tab show `●`
  before the file name while the buffer has edits. See [editor.md](editor.md).
- Rest the pointer on a background terminal tab to see the last lines of
  its output (`pane_tail`, plain text, no terminal rendering).
- Home board: group by `tag` gives one column for each tag and one column
  for no tag. A worktree with two tags has a card in each column. Drag a
  card from column A to column B to replace tag A with tag B. A drop on the
  no-tag column only removes tag A. The order inside a column stays the
  configured sort.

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
| a new tab | aperture cover over its pane, from the click | 440 ms |
| another tab | the old layout is swept away toward the tab you go to | 360 ms |
| the palette | opens through an iris; closes into its centre | 340 ms, 240 ms |
| a toast | opens through an iris from its corner | 380 ms |
| the app opens | AppKit draws the mark at once; when the first snapshot loads, an aperture cover opens from the centre | 720 ms |
| another view | aperture cover: a hexagon that turns as it opens | 440 ms |
| a pane that takes the place of the old one in its tab | halftone cover | 340 ms |
| the next tab after a close; a pane that falls asleep or wakes | silk cover: slow noise with a soft band | 460 ms |

A layout that is not kept yet gets the cover in place of the mask.

The sidebars slide. `--left-col` and `--right-col` are typed with
`@property`, so the shell grid moves them over `--dur-open`, and the
centre and the bottom strip follow on the same curve. Both sidebars stay
mounted while they are a rail or closed, so an opening one only shows; a
closing one stays visible for the length of the slide. Each keeps its open
width while its column moves, so its rows are clipped, not reflowed. A drag
of the boundary turns the slide off (`no-anim`) until the new width is set.
An inspector section opens and closes by its height, from the
`--collapsible-panel-height` that Base UI measures; the files section, which
fills the rest of the column, only fades.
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
  buttons with `topbar.folded`.
- Every top bar button keeps one 11 px slot on its right (`ActionSlot`):
  `↗` when it opens outside Tomo, the terminal mark when an Action runs in a
  tab, a green dot while that tab runs, the Firefly while it starts, and a
  red dot when it stopped with an error. A right-click opens the Action's
  menu. A failed one leads with what happened: `Test exited 1, 2m ago`,
  then `Show output`, `Run again` and `Edit in tomo.toml`.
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
| open | the flat list of spaces, 180 to 480 px | inspector sections |
| minimal | 48 px rail: Home with the attention count in its name, one mark per worktree | one icon per inspector section |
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
- The right rail shows `*` on git when the tree is dirty, `×` on the pull
  request when checks failed, `✓` when it merged, and `●` on processes
  when processes run. Each mark is a badge in the corner of the button
  (`.rail-marker`), over the icon, so the rail stays one straight column
  of icons. A click opens the inspector at that section (`rightSection` in
  UI state).
- The Files section has two views. The link in the heading changes the
  view, and the view does not persist. `recent` (the default) is a flat list
  of the 50 newest files, from the daemon call `fs_recent`. That call reads
  `git ls-files`, so it skips the files that `.gitignore` excludes. Each row
  shows the file name and a short age (`now`, `12m`, `3h`, `2d`). A hover
  shows the full path. The list loads again every 10 seconds. `tree` reads
  one directory at a time with `fs_list`, in the daemon order: directories
  first, then name. A click on a directory opens it in place. In both views,
  a click on a file opens it in an editor pane, and a right click gives the
  file menu: open in pane, open in editor, reveal in finder, copy path, copy
  relative path (`fileMenu` in `menus.ts`).
- The rail and the open inspector read one table of id, label, and icon in
  `app/src/rail.ts`. `SectionLabel` draws each inspector heading: the
  icon, the lowercase label, then the control of the section (`refresh`,
  `show`, or a count). An addon section calls `SectionLabel` with its own
  id, so it gets the icon of its `inspectorSections` entry.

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
  layout.css    shell grid and geometry, top strip, the space's head, tabs, inspector, resize handles
  sidebar.css   left navigation and the minimal rails
  home.css      the Home sections, list rows, and board
  terminal.css  the pane and its bar
  ../WorktreeRow.css      the worktree row and its lines, beside Sidebar.tsx and WorktreeLines.tsx
  ../editor/editor.css    editor pane notice bar, compare view, error body
  palette.css   command palette
  bottom.css    bottom strip, its previews and popovers, diagnostics
  interaction.css  motion, focus, hit targets, scroll, skeleton, empty and error states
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
