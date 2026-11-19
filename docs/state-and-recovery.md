# State and recovery

Tomo distinguishes three pane conditions. The GUI shows the word next to the
pane title, and `tomo pane list` prints it in the origin column.

| Condition    | Meaning                                                                                   |
|--------------|-------------------------------------------------------------------------------------------|
| **live**     | The process that the daemon started still runs in the same PTY, also after a daemon restart. |
| **restored** | The pane's process was gone. Tomo rebuilt the pane and started a fresh shell in the old cwd. |
| **resumed**  | Like restored, and Tomo also relaunched the agent from its native session reference.      |

Tomo never presents a resumed pane as the original process. The agent has the
same conversation, not the same pid.

## What survives what

| Event                  | Live processes | Tabs and layout | Scrollback            | Agent conversation           |
|------------------------|----------------|-----------------|-----------------------|------------------------------|
| GUI closes or crashes  | yes            | yes             | yes, in daemon memory | yes, untouched               |
| Daemon stops or dies   | yes, in the pane holder | yes    | yes, from the holder  | untouched                    |
| `daemon stop --kill-panes` | no         | yes             | last 1 MB, from disk  | resumed when a reference exists |
| Machine reboots        | no             | yes             | last 1 MB, from disk  | resumed when a reference exists |

### GUI close

The Tauri window is a client. Closing it drops one socket connection. The
daemon removes that client from its list and keeps every PTY, buffer, and
timer. When the window opens again, the bridge reconnects, the frontend sends
`subscribe`, receives a full snapshot, and each visible pane sends
`pane_attach`. The daemon answers with a paint of the pane's screen, then
streams new output. A running agent notices nothing.

### Daemon restart

A pane holder owns each PTY (see [pane-holder.md](pane-holder.md)), so a
daemon stop, an upgrade, or a crash does not end the panes. On a stop the
daemon writes each pane's scrollback to `<data dir>/scrollback/<pane id>.bin`
and detaches.

On the next start, `Daemon::restore` reads tabs and panes from SQLite. It
reattaches each pane whose holder is still there and whose process still
runs: the pane stays **live**, with the same pid, and the holder replays its
output ring. For every other pane, for example after a reboot or
`tomo daemon stop --kill-panes`, it:

1. loads the saved scrollback, when present, and appends a dim rule
   `──── before the restart ────`, where the old run ends;
2. starts a login shell in the saved cwd, or in the home directory when the cwd
   no longer exists;
3. when the pane has an agent kind and a session reference, queues the resume
   command line and marks the pane **resumed**; otherwise marks it
   **restored**.

The queued line is typed into the shell 200 ms after the shell's first
output. This keeps the user's shell environment (PATH, rc files) and leaves a
shell behind when the agent exits.

The window shows the origin on the pane's one bar, at its foot, in blue:
`Resumed after a restart  claude picked up its session`, or `Restored  the
old process was gone; a new shell in the same folder`. The tab shows a blue
dot. Both go on the first key in the pane, on the bar's `×`, or 10 s after
the pane came back, whether its tab was open or not. A pane of this Mac came
back when the daemon started, so a reload of the window does not bring the
note back. A pane of a remote machine counts from the time the window first
saw it. The client keeps both facts in the store (`originSeen`,
`originFirstSeen`) and drops them when the pane closes.

Tabs whose panes all vanished are deleted. Layout trees that reference a
missing pane are pruned to the panes that exist.

Tomo does not relaunch arbitrary commands. Only the shell and, for the three
supported agents, the native resume command run without user action. A pane
that ran an Action comes back as a plain shell in its cwd with the Action
label. The Action command does not run again; start it from the Action bar.

### Workspace in the GUI

The GUI saves its UI state to the daemon (`ui_state_set`, 300 ms after the
last change): view, active worktree, sidebar widths and open state, collapsed
and hidden repos, sidebar order, Home options, and appearance (theme, accent,
zoom, terminal font size). The daemon owns tab order, the active tab, layout
trees, and split ratios. On start, `sanitizeUi` in `app/src/uiState.ts` checks
every saved field: a width is clamped to 180–480 px, an unknown value falls
back to its default, and a `worktree` view whose worktree is gone opens Home.

### Reboot

Same as a daemon restart. The GUI or the CLI starts `tomod` on first use.

## Scrollback replay

Each pane keeps the last 1 MB of raw output in daemon memory, and a Ghostty
screen of the pane. On attach, the daemon sends a paint of that screen as the
first `pane_output` frame: history, screen, cursor and modes (see "Reattach"
in [architecture.md](architecture.md)). A paint holds no terminal queries.
With the `rio` or `xterm` engine, the daemon sends the raw buffer instead,
and xterm.js parses it like live output.

Raw output can contain terminal queries: device attributes (`ESC[c`), cursor
position (`ESC[6n`), mode reports (`ESC[?…$p`), color queries
(`OSC 10;?`, `OSC 11;?`), and termcap requests (`DCS +q…`). A terminal answers
these by typing a reply. During replay the process that asked is gone, so the
reply would land in whatever now reads the PTY. `pty::strip_terminal_queries`
removes these sequences from the replayed buffer. Live output is never
modified.

After replay the frontend fits the terminal, which sends a resize. A
full-screen program then repaints itself.

## Agent session references

The daemon stores one `session_ref` per pane. It comes from the spawn command
or from a hook report, whichever arrives.

| Agent  | Reference                                | Set at spawn                       | Resume command                      |
|--------|------------------------------------------|------------------------------------|-------------------------------------|
| Claude | session UUID                             | yes, Tomo generates it (`--session-id`) | `claude --settings <hooks> --resume <id>` |
| Codex  | session UUID from the first hook          | no                                 | `codex --no-daemon -c <trust> resume <id>` |
| Pi     | session file path, or the session id     | yes, Tomo generates the id (`--session-id`) | `pi -e <extension> --session-id <id>`, or `--session <file>` |
| OpenCode | session id `ses_…`                     | yes, Tomo generates the id (`--session`) | `opencode --session <id>`           |

Claude, Pi, and OpenCode are resumable from the first prompt because Tomo
chooses the id before launch. Codex becomes resumable once its first hook
reports, which needs the user-level hooks from `tomo integrations install`.

A resume can also set environment variables, from `resume_env` in the
provider table (`crates/tomod/src/providers`). Claude sets
`CLAUDE_CODE_RESUME_INTERRUPTED_TURN=1`, so a turn that a daemon restart cut
off continues by itself, and `CLAUDE_CODE_RESUME_INTERRUPTED_TURN_MAX_AGE_MS`
to one hour, so a stale turn does not. A tool call that was running is not
finished or run again: Claude marks it as cut off. Subagents and background
shells do not come back. A new provider adds its own switches to its
`resume_env`.

A reference is only a pointer. The transcript stays in the agent's own store.
If the agent cannot find the session, it says so in the pane and Tomo marks
the presence exited.

## Agent state after restart

A restored agent pane starts with state `unknown`. The first hook or
extension event sets the real state. If the agent process never appears, the
state stays `unknown` and the pane shows the shell.

## When a pane ends, or its line is gone

A tab holds one pane, so the pane's state is the tab's state. The pane keeps
its last output, dimmed, and its one bar says what happened:

| Case | Bar | Actions |
|------|-----|---------|
| The agent ended as asked, or the pane's process exited | `Exited 12m ago` | `Close`, `New session`, `Resume` (a plain shell: `Restart`) |
| The agent died, or a signal ended the process (exit code 128 + n) | `Crashed 2m ago  signal 9`, in red | `Close`, `Copy log`, `Resume` |
| The daemon link is lost | no pane bar; the window's bottom bar says it | none |
| The machine of a remote space drops | `jimbo is unreachable`, red, and `reconnecting` | none |

`Resume` starts the agent again in its saved session, `New session` starts
it fresh, and `Restart` opens a new shell in the pane's folder. Each one
opens the new pane in the same tab and then closes the old pane. `Copy log`
copies the last 400 lines of the output. The time of an exit comes from the
agent's last change; for a plain pane, the daemon keeps no exit time, so the
window counts from when it first saw the process gone.

While the daemon link or a remote line is gone, the panes dim and take no
keys, so nothing typed is lost. App shortcuts still work.

## Attention items

Attention items live in SQLite and survive restarts. Focusing a pane marks its
unviewed items viewed. `tomo attention clear` removes all. The daemon prunes
viewed items beyond the newest 200 on start.

## Archived worktrees

`tomo worktree archive` is the only Tomo action that removes a worktree
directory. The steps, in order:

1. The worktree enters the `archiving` state (`Worktree.archiving`), and
   clients see it at once. A second archive of the same worktree is refused.
2. `worktree.before_archive` hooks run and Tomo waits for them. A non-zero
   exit or a timeout aborts with error code `aborted`; nothing changed.
3. The checkpoint (below). A refusal here is a `conflict` error; nothing
   changed.
4. Every pane of the worktree closes and the processes those panes own are
   killed. Observed processes are never touched.
5. The tree moves to a hidden sibling (`.<name>.tomo-trash-<ms>`), which is
   instant on the same volume. `git worktree remove --force` then makes Git
   forget only this worktree, and a detached `rm -rf` deletes the files. The
   delete outlives the daemon. Git keeps the branch. A repository worktree
   has about 240,000 files, so an inline delete under the 20 s git timeout
   failed. The same step finishes a tree that an older remove left half
   deleted: such a tree has no `.git` file, so the checkpoint skips it.
   At startup the daemon deletes any `.tomo-trash-` sibling that a delete
   did not finish, for example after a reboot.
6. The metadata row gets `archived_at_ms` and `archived_branch`, and
   `worktree.archived` fires.

### The checkpoint

A successful normal archive leaves all non-ignored user work recoverable
from the branch. Step 5 deletes the directory, so the checkpoint runs first.
The checkpoint commit runs with `core.hooksPath=/dev/null` and `--no-verify`:
it is a snapshot, not a commit that a person wrote, so a lint or typecheck
hook of the repository does not refuse it.

| Mode              | CLI               | Behavior                                                                 |
|-------------------|-------------------|--------------------------------------------------------------------------|
| `checkpoint`      | default           | When the tree is dirty, `git add -A` and commit `tomo: archive checkpoint`. A clean tree gets no commit. |
| `require_clean`   | `--no-checkpoint` | Refuse a dirty tree.                                                     |
| `discard`         | `--discard`       | No checks and no commit. Uncommitted changes are lost.                   |

`git add -A` stages untracked files, so they are in the checkpoint. Ignored
files are not. The default config has a `worktree.before_archive` hook that
deletes `node_modules` and the other build directories, so they are gone
after an archive. Without `discard`, Tomo refuses a detached HEAD and a
tree with unresolved merge conflicts. Both refusals happen before any pane
closes, so the worktree stays as it was.

The result carries `checkpoint_commit`: the new commit id, or `null` when
nothing was committed.

The worktree still shows in Home under the archived filter with its
metadata and town identity. `tomo worktree restore` first checks that the
branch still exists, then runs `git worktree add` at the old path (or under
the configured parent when the old parent is gone), clears the archived
mark, and fires `worktree.restored`. The branch comes back with the
checkpoint commit on it, so the restored tree holds the work that the
archive found. Tabs and panes are not restored; the worktree opens with a
fresh shell.

Hooks never block recovery. A failed or missing hook script logs a warning
and a `HookRan` event; only the `before_archive` gate can stop anything, and
it can stop only an archive.

## Reopen a closed tab

Cmd+Shift+T (`reopen_tab`, palette `Reopen closed tab`) calls
`tab_reopen { worktree_id }`. The daemon keeps the 10 most recently closed
tabs in memory. `tab_close` records a tab, and `pane_close` records a tab
when it closes the last pane. Each press takes the newest entry of the
current worktree. An empty stack answers `not_found`, and the GUI shows
nothing.

The record holds the title, the place in the tab bar, the layout tree with
its ratios, the active pane, and for each pane:

| Pane           | Comes back as                                                   |
|----------------|-----------------------------------------------------------------|
| Terminal       | A new shell in the same cwd with the same title                 |
| Agent          | A shell that runs the native resume command for the same session |
| Agent without a session reference | A plain shell                                |
| Editor         | An editor pane at the same file and cursor                      |
| Action         | A plain shell in its cwd with the Action label; the command does not run |

The stack does not survive a daemon restart. Archive closes panes without a
record. `scripts/torture/continuity.sh` covers these cases.

## What is not recovered

- Environment variables a user exported by hand in a pane.
- The alternate-screen state of a program that died with the daemon; only its
  last output is replayed.
- Processes that a pane started. They died with the PTY.
