# Notifications

Tomo uses five concepts for messages. Each concept answers a different
question. Do not use one concept for the job of another.

| Concept | Question | Where it shows | Lifetime |
|---------|----------|----------------|----------|
| Status message | "Is it done?" | the bottom strip | about 2.5 s |
| Row error | "Why did this space's action fail?" | the space's row, under its name | until Retry, Escape, or the next success |
| Pane bar | "What is this pane's state?" | the foot of the pane | while the state lasts |
| Toast | "Must I look at this now?" | the toast dock, bottom right | 4 to 12 s, or until dismissed |
| Attention | "What still needs me?" | Home, the sidebar, the rail | until resolved |
| Activity | "What happened?" | Home "since you left", `tomo activity`, the palette search | persistent |
| Diagnostics | "What did Tomo itself do?" | the daemon health area | the last 200 entries |

A toast and a desktop notification are delivery channels. They are not
state. When you dismiss a toast, the attention item and the Activity event
stay.

## Client API

The store in `app/src/store.ts` has one function for each channel:

| Function | Use it for | Examples |
|----------|-----------|----------|
| `showStatus(text)` | a small, explicit operation that succeeded | `Copied path`, `Theme changed`, `Archived aogashima`, `Sent 3 notes to Claude`, `Hooks installed` |
| `setRowError(id, { op, message, retry? })` | a failed action of one space | archive, restore |
| `toast({ level, title, detail?, actions?, key?, sticky? })` | a failure of the app or an exceptional event | `Could not save Sidebar.tsx`, `Storybook crashed`, `Config problem` |
| `failToast(title)` | a `catch` handler for a failed explicit operation | `rpc(...).catch(failToast("Kill failed"))` |
| `recordDiagnostic(level, source, message)` | Tomo internals on the client | a menu bar install failure, a reconnect |
| `dismissToastKey(key)` | remove a keyed toast when its cause is gone | the daemon comes back; an attention item is resolved |

Rules:

- Never use a status message for a failure, a warning, a checkpoint, or a
  crash.
- Do not show a toast for a success that the UI already shows.
- Do not put Tomo internals in Activity. Put them in Diagnostics.
- One place per kind of news. A failure of one space goes to its row and
  never also to a toast.
- A toast title is short. The detail is one muted line. A toast has at most
  two actions.

## Copy

- Success: past tense and the name. `Archived Nanae`, `Copied branch name`.
- Failure: what failed, then why, in plain words. `Could not save
  Sidebar.tsx`, `The disk is full.` No error codes in a title.
- Needs you: the agent, then the ask. `claude asks for a review`, `codex has
  a question`.
- Never: dot separators (` · `), "Oops", exclamation marks, or a toast that
  only says something worked.
- Actions: at most two. The one that fixes it is on the right. `×`
  dismisses.

## Routing

`route(kind, context, target)` in `app/src/notifyRoute.ts` is a pure
function. It gives the channels for one event. The context holds the window
focus, the `[notifications] desktop` setting, the current view, the active
worktree, and the focused pane. The user "looks at" an event when Tomo is
focused on its pane, or on its worktree when the event has no pane.

| Event | Tomo focused, looks at it | Tomo focused, elsewhere | Tomo not focused |
|-------|---------------------------|-------------------------|------------------|
| small success (copy, theme, reopen, send) | status | status | status |
| a space action failed (archive, restore) | row | row | row |
| Action started, Action completed normally | nothing | nothing | nothing |
| crash | pane | pane + toast | pane + toast + desktop |
| agent waiting | nothing (marked seen) | nothing | desktop |
| human checkpoint | chime + pane | chime + pane + toast | chime + pane + toast + desktop |
| config warning, app failure | toast | toast | toast |
| daemon reconnected quickly | nothing | nothing | nothing |
| daemon disconnected for longer than the grace period | bottom bar | bottom bar | bottom bar |


`row` and `pane` render from state: the row error and the pane bar. The
Inbox and the dock badge also render from state, for every item that needs
you.

"Nothing" means that only state changes. The sidebar, the rail, the tab
dots, and Home always render attention from state. Desktop
notifications need `[notifications] desktop` (on by default). The chime
plays only when `[notifications] sounds` is on.

`attentionDelivery` applies the table to an `attention_added` item and
builds the toast:

- A crash toast is an error: `Storybook crashed`, `exit code 1 in
  aogashima`, with `Logs` (focus the pane) and `Restart` (restart the
  Action).
- A checkpoint toast is a warning: `claude asks for a review in aogashima`,
  the message, with `Open` and `Resolve`.
- A desktop notification has the space as its title. The line says what
  happened (`claude asks for a review`), and the agent's own words follow on
  the next line. Clicking it opens that tab.
- The toast key is `attention:<id>`. When the item is resolved or all
  attention is cleared, the toast goes away.

## Status message

`StatusSlot` in `app/src/shell/StatusSlot.tsx` shows the newest message
with a leading `✓` for 2.5 s. A new message replaces the old one. There is
no stack. The message fades in and out in 100 to 140 ms, and not at all
when the system asks for reduced motion. The slot is one polite live region
that stays mounted, so a screen reader reads each message once.

## Toast dock

`ToastDock` in `app/src/shell/ToastDock.tsx` sits 12 px from the right and
12 px above the bottom strip. The newest toast is nearest the bottom. Three
show at most; a quiet `2 more` above them shows the rest. The store keeps
the 12 newest.

| Level | Icon | Lifetime |
|-------|------|----------|
| info | `Info`, grey | 4 s |
| warning | `TriangleAlert`, yellow | 7 s |
| error | `CircleAlert`, red | 12 s |

- The icon says the level. There is no coloured edge and no tint.
- The timer stops while the pointer is on the toast or the focus is in it.
- A `sticky` toast stays until the user or its owner dismisses it.
- A toast with the same `key` replaces the older one.
- Two actions at most (`toastActions` in `shell/toastStack.ts`). The last one
  is the fix: a tinted button on the right. The first is quiet text. `×`
  dismisses. Escape dismisses the toast that has the focus. An action also
  dismisses its toast.
- The dock is a polite live region named `Notifications`.
- The config-problem toast names the first bad setting and offers
  `Open config` and `Copy prompt`. The prompt names the setting, the bad
  value, the path of config.toml, and the config docs
  (`configProblemToast` in `notifyRoute.ts`).
- Styles are in `app/src/styles/toast.css`: a popover card, a 6 px rise and
  fade on entry, and the iris from its corner.

## Row errors

`RowErrorLine` in `app/src/RowError.tsx` shows the reason under the space's
name, where the branch line was: `Archive failed: uncommitted changes`
(`rowErrorText`), in red, with `Retry` when the action can run again. Its
props are the worktree id, the op, the message, and `retry`. `RowError`
reads the same from the store. Retry or Escape clears it.

## Pane bar

Each pane has at most one bar, at its foot. See the "Tabs and panes"
section of [ui.md](ui.md) and [state-and-recovery.md](state-and-recovery.md).
A crash and a review request always show there, also when a toast is not
due.

## Daemon health

`stepHealth` in `app/src/shell/daemonHealth.ts` is a pure state machine.
`useDaemonHealth` runs it from the connection state and writes
`daemonHealth`.

| From | Event | To | Effects |
|------|-------|----|---------|
| healthy | connection lost | reconnecting | none |
| reconnecting | connection back | healthy | diagnostic `reconnected after 1.2 s` |
| reconnecting | grace period (4 s) ends | disconnected | diagnostic `daemon disconnected`; the bottom bar says `Daemon not responding`, and every pane dims and takes no keys |
| disconnected | connection back | healthy | diagnostic `reconnected after …`; the bottom bar says `connected`, then fades |

At start, the state is `reconnecting`. If the daemon is not there after the
grace period, the diagnostic is `daemon not reachable`.

## Daemon diagnostics

`Daemon::diagnostic(inner, level, source, message)` keeps the last 200
entries and pushes the `diagnostic` event. `diagnostics_list { limit? }`
returns them, newest first. `Daemon::diagnostic_on_change(inner, source,
subject, problem)` records an entry only when a problem appears, changes,
or clears (`<subject>: ok again`). Polls use it, so a problem that stays the
same records once.

| Source | Entry | Level | Also a toast |
|--------|-------|-------|--------------|
| `config` | `config reloaded` when config.toml changes | info | no |
| `config` | `config: <first issue> (+N more)` when the issues change | warning | a `notice` when the new issues include an error |
| `config` | `<path>/.tomo.toml: <error>` | warning | a `notice` |
| `usage` | `<provider> usage: <reason>` when a provider becomes unavailable | warning | no |
| `hooks` | `<event> hook failed: <command>` | warning | no; Activity keeps `hook failed` |
| `runtime` | `port scan: lsof failed: <error>` | warning | no |
| `runtime` | `port scan: lsof did not answer in 2 s`, when the call passes its deadline | warning | no |
| `integrations` | `<agent>: <reason>` for a partial integration | warning | no |
| `daemon` | `pane <id>: the terminal did not go quiet, so Tomo did not type <line>` | warning | no |
| `daemon` | reconnect and disconnect, from the client | info, error | see Daemon health |
| `app` | a menu bar install failure, from the client | error | no |

The daemon keeps the `notice` event for events that deserve a toast: a new
config error, a malformed `.tomo.toml`, an editor fallback, and a usage
threshold crossing. Archive success is not a notice: the client shows
`Archived <name>` as a status message, and Activity records it.

## Tests

- `app/src/notifyRoute.test.ts`: every row of the routing table, scenarios
  D, E, and F, the desktop copy, and the config-problem prompt.
- `app/src/paneBarModel.test.ts`: the pane bar, the tab marks, the row
  error text, and the toast stack.
- `app/src/shell/daemonHealth.test.ts`: scenario G.
- `app/src/notify.test.ts`: scenario C (copy shows a status and no toast)
  and scenario D (a dismissed crash toast leaves the attention item).
- `problem_change` in `crates/tomod/src/daemon.rs` and `issues_summary` in
  `crates/tomod/src/settings.rs`.
- `scripts/torture/diagnostics.sh`: a broken config.toml records one
  warning, a fixed file records `config reloaded`, a new config error
  pushes a notice, and none of it goes to Activity.
