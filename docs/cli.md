# CLI reference

`tomo` is a client of `tomod`. Every command below connects to the daemon
over its Unix socket. When the daemon is not running, most commands start it
and wait up to five seconds. `tomo daemon status`, `tomo daemon stop`, and
`tomo hook` never start it.

## Global options

| Option   | Effect                                                     |
|----------|------------------------------------------------------------|
| `--json` | Print the daemon's structured result as pretty JSON.       |

## Environment

| Variable           | Effect                                                                 |
|--------------------|------------------------------------------------------------------------|
| `TOMO_DATA_DIR`    | Data directory. Default: `~/Library/Application Support/tomo`.         |
| `TOMO_SOCKET`      | Socket path. Default: `<data dir>/tomod.sock`.                         |
| `TOMO_DAEMON_BIN`  | Path of `tomod` to start. Default: a `tomod` next to `tomo`, else `PATH`. |
| `TOMO_PANE_ID`     | Set inside every Tomo pane. Default pane for pane and agent commands.  |
| `TOMO_WORKTREE_ID` | Set inside every Tomo pane. Default worktree when none is given.       |
| `TOMO_SSH`         | The ssh binary that the daemon uses for machines. Default: `ssh`.      |

Inside a Tomo terminal, commands that take a worktree or pane need no
argument. Outside one, the current directory resolves the worktree.

## Arguments

A **worktree** argument is one of:

- a worktree id (`tomo worktree list` prints it);
- `.` or any path; the daemon finds the worktree that contains it;
- nothing; `TOMO_WORKTREE_ID`, else the current directory.

A **repo** argument is an id, a repository name, or a path.

A **pane** argument is a pane id, or nothing for `TOMO_PANE_ID`.

## Commands

### status

```bash
tomo status
```

Daemon version, pid, socket, data directory, counts, and integration state.

### daemon

```bash
tomo daemon status    # exit code 3 when not running
tomo daemon start
tomo daemon stop
```

`stop` writes scrollback to disk and hangs up every pane shell.

### repo

```bash
tomo repo list
tomo repo add <path>
tomo repo remove <repo>
tomo repo clone <url> <dest>
```

`add` accepts any path inside a repository; the daemon records the top
level. `remove` forgets the root; worktree metadata stays in the database.

### space

```bash
tomo space list [--all]
tomo space new [folder] [--name N] [--agent claude] [-- "first task"]
tomo space new --project <repo> --branch <branch> [--agent codex] [-- "first task"]
tomo space new [folder] --machine <name> [--name N] [--agent claude]
tomo space open <space>
tomo space close <space>
tomo space import [--machine <name>] [--list] [--limit N] [--days D]
tomo space import <session> [--machine <name>]
```

A space is a place with tabs; a tab is one terminal. A worktree space is a
git worktree of a project. A loose space is a name and a folder: each tab
starts there, and can go anywhere. A loose space with no name takes the name
of the folder its first terminal is in, and follows it until you rename it.

`list` shows the open spaces, the ones with tabs; `--all` adds the closed
ones. `new` makes a loose space at the folder (default: the current folder),
or with `--project` a new worktree on a new branch. Then it opens a first tab:
a shell, or the agent from `--agent` with the words after `--` as its first
message. `open` opens a space: its tabs, or a first shell. `close` ends the
processes of a space's tabs and removes the tabs; the worktree or the loose
space stays, so `open` brings it back. A space argument is an id, a name in
any case, or a path. Archive is for worktrees only. With `--machine`, `new`
makes the space on that machine; the folder is a path there, and the default
is the home folder there.

`import` works with the agent sessions that a machine keeps and that no tab
runs: Claude Code, Codex, Pi and OpenCode, in every folder. With no session,
or with `--list`, it lists them, newest first: the age, the agent, the start
of the id, the space, the folder and the title. The space column is `space`
when a space holds the folder, `new` when the import makes a loose space,
and `gone` when the folder no longer exists. `--limit` sets the most rows
(default 50), and `--days` keeps the sessions with activity in the last D
days. With a session id, or the start of one, `import` resumes that session
in a new tab: in the worktree that holds the folder, or in a loose space at
the folder. When no space has the folder, it makes a loose space there. With
`--machine`, the sessions and the space are on that machine. See
[machines.md](machines.md#import-sessions).

### machine

```bash
tomo machine list
tomo machine add <name> <ssh target>
tomo machine remove <name>
tomo machine dial <name>
tomo machine update <name> [--from <folder>]
tomo machine open <name> <path> [--line N]
tomo connect
```

A machine is another computer that this Tomo reaches over SSH; see
[machines.md](machines.md). `add` needs a key login that works. `remove` takes
the spaces of the machine out of this Tomo; its terminals stay alive there.
`dial` dials at once and does not wait for the backoff. `open` opens a file or
folder of the machine in the editor of this machine, in its remote mode (VS Code
and its forks, Zed); another editor gets an error. `update` copies this
`tomo` and `tomod` to the machine when it has the same OS and CPU, or the build
in the folder of `--from`, and restarts the daemon there; its terminals stay
alive. `tomo connect` joins stdin and
stdout to the daemon, and starts it when it does not run. The other machine
runs it over SSH.

### port

```bash
tomo port forward <port> [--space S]
tomo port list
tomo port stop <port> [--space S]
```

`forward` forwards a port of a space on another machine to this Mac over SSH,
and prints the address here, such as `http://localhost:5173`. When that port is
in use here, the forward takes the next free port and says so. A space of this
Mac needs no forward: it prints its own address. `list` prints each forward:
the machine and its port, the port here, the state (`starting`, `on`,
`waiting`, `failed`), the space, and the address or the problem. `stop` ends
the forward. `--space` takes an id, a name, or a path; the default is the space
of `TOMO_WORKTREE_ID`, else the space of the current folder. See
[machines.md](machines.md#ports).

### worktree

```bash
tomo worktree list
tomo worktree current
tomo worktree refresh
tomo worktree create --repo <repo> [--branch <name>] [--new] [--from <ref>] [--path <dir>] [--town <slug>]
tomo worktree archive <worktree> [--no-checkpoint] [--discard]
tomo worktree restore <worktree>
tomo worktree open <worktree>
tomo worktree metadata get [worktree]
tomo worktree metadata set [worktree] [--name N] [--tags a,b] [--clear-name] [--clear-tags]
```

`create` runs `git worktree add`. Without `--path` Tomo names the directory
after a Japanese town: `<parent>/<town slug>`, where the parent is
`worktree_parent_dir` from the config, else `~/tomo/worktrees/<repo>`. The
`<repo>` part is the directory name of the repository, not its path, so two
repositories with the same directory name share one directory. Tomo makes the
directories that the path needs. A name that is already taken there fails in
`git worktree add`, the same as any other path that exists. Only a new worktree
follows this rule: a worktree that exists keeps its path, and `restore` only
puts a worktree in the parent above when its own parent directory is gone.
Without `--branch` the worktree gets the branch `<branch_prefix><worktree
name>`, and Tomo always creates it. `branch_prefix` is empty by default, so
the branch is the worktree name alone; see
[data-model.md](data-model.md). A branch that exists already fails in
`git worktree add` with its own message.
`--town` picks a specific town that is not unlocked yet; otherwise Tomo
picks one by rarity weight. The town becomes the display name unless you
set one. `--new` passes `-b`; `--from` gives the start point for a new
branch. After a successful create the `worktree.created` hooks run.

`archive` marks the worktree as archiving, runs the `worktree.before_archive`
hooks (a non-zero exit aborts), commits a checkpoint when the tree is
dirty, closes the worktree's terminals, kills the processes they own, and
moves the tree aside, makes Git forget that one worktree, and deletes the
files in the background. The default `worktree.before_archive`
hook deletes the build directories; see [hooks.md](hooks.md). The branch is kept, with the checkpoint on
it. The worktree stays listed as archived.

`--no-checkpoint` refuses a dirty tree with a conflict error instead of a
commit. `--discard` skips the checkpoint and its checks; uncommitted
changes are lost. Without `--discard`, a detached HEAD or an unresolved
merge conflict is refused before any pane closes. The printed result:

```text
archived a3dc426aa592
checkpoint 1f3a9c2 tomo: archive checkpoint
branch kept: feat/labor-relations
```

The second line reads `checkpoint not needed (clean)` when nothing was
committed. With `--json` the result is an `ArchiveResult`:

```json
{
  "worktree_id": "a3dc426aa592",
  "branch": "feat/labor-relations",
  "checkpoint_commit": "1f3a9c2…"
}
```

`restore` checks that the branch exists, runs
`git worktree add <old path> <branch>`, and clears the archived mark.
Both refuse the main worktree. See
[state-and-recovery.md](state-and-recovery.md).

`open` makes sure the worktree has a tab and a pane, then focuses that pane
in the GUI.

`metadata set --tags` replaces the whole tag list. Tags keep no leading `#`,
and Tomo removes a tag that occurs two times. A tag change fires
`worktree.tags_changed` with the previous tags. Only you change tags: no
addon writes them.

```bash
tomo worktree metadata set . --tags labor,ready
```

### action

```bash
tomo action list [worktree]
tomo action run <action> [worktree]
tomo action stop <action> [worktree]
tomo action restart <action> [worktree]
```

Actions come from `[[actions]]` in `<worktree>/.tomo.toml`, or from the
repository file when the worktree has none. See [actions.md](actions.md).
`list` prints one line per action with id, label, mode, show, and command,
then one line that names the file the set came from; a malformed file adds
a `warning:` line with the first problem:

```text
serve          Serve              pane      topbar  pnpm dev
from the repository .tomo.toml
```

With `--json` the result is the whole `ActionSet`: `worktree_id`,
`actions`, `error`, and `from_repo`. It was the `actions` array alone
before, thus a client that reads the output must now read `.actions`.

`run` starts the action, or focuses its pane when the same action already
runs there:

```text
Storybook started in pane 5cac1495a647
Storybook already running in pane 5cac1495a647
Zed launched
```

`stop` kills the processes in the action's pane and closes it; nothing
happens when the action does not run. `restart` is a stop followed by a
run. An unknown action id is a not-found error that lists the known ids.

### towns

```bash
tomo towns list [--unlocked]
tomo towns pick
```

`list` prints every town with slug, name, Japanese name, prefecture, and
rarity; `--unlocked` limits it to towns that name a worktree. `pick` prints
the town that the next `worktree create` would use, without unlocking it.

### tab

```bash
tomo tab list [worktree]
tomo tab create [worktree] [--title T]
tomo tab rename <tab> <title>
tomo tab close <tab> [--force]
tomo tab equalize [tab]
tomo tab rotate [tab]
```

A new tab always gets one shell pane. `close` fails with a conflict error
when a pane still runs child processes; `--force` closes anyway.
`equalize` gives every pane in the tab the same size. `rotate` flips the
split around the active pane between side-by-side and stacked. Without an
argument both use `TOMO_TAB_ID`, else the tab of `TOMO_PANE_ID`.

### pane

```bash
tomo pane list [--worktree W]
tomo pane create [--worktree W] [--cwd DIR] [--tab T] [--title T] [-- <command...>]
tomo pane split [pane] [--right] [--down] [-- <command...>]
tomo pane swap <pane-a> <pane-b>
tomo pane zoom [pane]
tomo pane focus [pane]
tomo pane send <text> [--pane P] [--no-newline]
tomo pane read [pane] [--lines N]
tomo pane close [pane] [--force]
tomo pane rename <title> [--pane P]
tomo pane kill-tree [pane]
tomo pane sleep [pane]
tomo pane wake [pane]
tomo pane keep-awake [pane] [--off]
```

`read` prints what the pane shows now, one row per line; `--lines N` prints
its last N lines of output instead. An agent can read another pane this way.

`send` types the text, then the Enter key (CR), so a raw-mode agent submits it as a
shell does. `--no-newline` leaves out the Enter key.

`create` splits the active pane of the active tab; without a tab it creates
one. A trailing `-- cmd args` runs that program instead of a login shell.
`split --right` (default) puts the new pane beside the target; `--down`
puts it below (`--vertical` still works). `swap` exchanges two panes of the
same tab. `zoom` asks the GUI to show one pane full size or to unzoom it;
the saved layout does not change. `kill-tree` sends SIGTERM to every
process under the pane shell, then SIGKILL 2 s later to each one that is
still there, and keeps the shell.

`sleep` ends the idle agent of the pane now and keeps its session; see
[sleeping-agents.md](sleeping-agents.md). It refuses an agent that works,
has a child process, has a running subagent or an open attention item, or
has input that was not sent. It does not wait for the idle period, and it
ignores the CPU, on-screen, and keep-awake rules. `wake` types the resume
line into the pane's shell. `send` to a sleeping pane wakes the agent and
gives it the text after its first hook event. `keep-awake` stops the pane
from sleeping after the idle period; `--off` lets it sleep again.

### agent

```bash
tomo agent list [--worktree W]
tomo agent spawn <claude|codex|pi|opencode> [--worktree W] [--cwd DIR] [--split] [--resume REF] [-- <extra args>]
```

`spawn` creates a pane in the worktree, starts a login shell, and types the
agent command with Tomo's hooks or extension. It prints the pane id, tab id,
and the session reference when known. `--split` splits the calling pane
(`TOMO_PANE_ID`). `--resume` passes a native session reference.

Example from inside a Claude pane:

```bash
tomo agent spawn codex --cwd .
```

Codex starts in a new pane of the same worktree and appears in the GUI at
once.

### ps

```bash
tomo ps [--worktree W]
```

Processes that Tomo owns (descendants of a pane shell) and processes it
observes (cwd inside a worktree), grouped by worktree with a memory total.
Owned processes are indented by depth. Observed ones are labeled.

### pr

```bash
tomo pr [worktree]
```

Shows the GitHub pull request for the worktree's branch: number, title,
state, draft flag, review decision, check counts, and URL. Needs the `gh`
CLI logged in. The daemon caches the answer for one minute per worktree
and the right panel shows the same data.

```bash
tomo reviews [--refresh]
tomo review-open <repo> <number>
```

`tomo reviews` lists the open pull requests in the GitHub repositories of
Tomo, and yours that merged in the last 7 days. Your own have the reason
`mine` or `merged`. The most urgent comes first. Each line shows the
reason, the number, the title, the author, the size, and the review decision.
`--refresh` asks GitHub now. Without it, a list of the last minute answers.
`tomo review-open` makes or updates the worktree of one pull request in that
list, and prints its id. See
[features/github.md](features/github.md#reviews).

### usage

```bash
tomo usage [--refresh]
```

Shows each provider's allowance windows: label, percent used, and the time
until the reset. `--refresh` fetches now instead of using the daemon's last
poll. A provider without a reliable source prints `unavailable` and the
reason. See [usage.md](usage.md) for the sources and the mock file.

### kill

```bash
tomo kill <pid>
```

Kills the process and its descendants. Refused unless Tomo owns the pid.

### notify

```bash
tomo notify "<message>" [--level attention|info] [--worktree W]
```

Creates an attention item. Inside a pane, the pane and worktree come from
the environment. Level `attention` raises the sidebar and title bar
indicator; `info` records only.

### message

```bash
tomo message <to> "<text>"
```

Pastes the text into a live agent as a new prompt, under a line that names
the sending space and the exact reply command. `<to>` is a space name or id
with exactly one agent, or the pane id of an agent. Put `<machine>/` in front
for another machine. The sender is the pane that runs the command. See
[messages.md](messages.md).

### attention

```bash
tomo attention list
tomo attention next     # focuses the pane and marks the item viewed
tomo attention clear
```

`list` prints unresolved items only, with their kind (`waiting`,
`checkpoint`, `crash`) and URL. A resolved item is history; see
`tomo activity`.

### checkpoint

```bash
tomo checkpoint "<message>" [--url U] [--title T] [--worktree W] [--pane P]
tomo checkpoint resolve <id>
```

Asks a human for a review or a decision. The worktree and pane default
from `TOMO_WORKTREE_ID` and `TOMO_PANE_ID`, then from the current
directory, so an agent inside a pane needs no arguments. `--title` becomes
the attention message and the message becomes the activity detail. The
result is the attention item; with `--json` it is one object. `resolve`
closes a checkpoint or a crash item by id and records
`checkpoint_resolved`. Because `resolve` is a subcommand, a checkpoint
whose message is the single word `resolve` needs `--title`. See
[activity.md](activity.md).

### activity

```bash
tomo activity [--limit N] [--needs-me] [--worktree W]
```

The history of meaningful events, newest first, 100 by default:

```text
14:02  Storybook listens on 6006 · localhost:6006
14:01  Claude is waiting for you
13:58  Storybook started
```

`--needs-me` keeps only the events whose attention item is still open.
`--worktree` filters by worktree; without it every worktree is listed,
also inside a pane. See [activity.md](activity.md).

### skill

```bash
tomo skill
```

Prints the manual for an agent that runs in a Tomo pane: the variables it
gets, the rules (look first, do not move the person, ask with a
checkpoint), and every command. A test fails when the manual leaves out a
command.

### insights

```bash
tomo insights [--days 7] [--json]
tomo insights events [--name 'menu.*'] [--limit 50] [--days 7] [--json]
tomo insights sql "SELECT name, COUNT(*) FROM events GROUP BY 1 ORDER BY 2 DESC" [--json]
```

Product events, kept in the daemon's database on this machine. Nothing leaves
the machine. Each event has a time, a `name`, a `source` (`app`, `cli`,
`agent`), and `props`: short words such as `via: "palette"`. An event never
holds a path, a branch, or text that you type. Tomo deletes events that are
older than 90 days.

- The daemon records each call that changes something as `call.<method>`,
  such as `call.pane_swap` or `call.worktree_open`. A call from the CLI in a
  pane whose agent is live has the source `agent`. Reads, polls, hooks,
  typing, focus, search, and resizes are not recorded.
- The app records what never reaches the daemon: `view.opened {view}`,
  `ui.changed {key, value}`, `command.ran {command, via}` where `via` is
  `key`, `palette`, `menu`, or `button`, `menu.opened {menu}`,
  `menu.chose {menu, item}`, `palette.opened`, `settings.section {section}`,
  `inspector.section {section, open}`, and `theme.picked {theme}`.

`tomo insights` prints each event with its count by source, then the app
events and commands that did not happen in the period. `events` prints the
newest events; `--name` takes a glob. `sql` runs one read-only query on its
own connection, stops it after 3 s, and prints at most 1000 rows. The table is
`events (at_ms, name, source, props)`; `props` is JSON, so use
`json_extract(props, '$.via')`.

### runtime

```bash
tomo runtime [worktree]
```

Ports that processes inside Tomo panes listen on: `port protocol pid
process action pane`. Without an argument it uses `TOMO_WORKTREE_ID`, else
every worktree. A process outside every pane is never listed. See
[runtime.md](runtime.md).

### hook

```bash
tomo hook <claude|codex|pi|opencode>
```

Reads a hook payload from stdin and forwards it. Exits silently without
`TOMO_PANE_ID`. Used by the generated hook configurations, not by hand.

### integrations

```bash
tomo integrations status
tomo integrations install
```

`status` prints one line per agent with a level and a reason:

```text
Claude  ✓ full            lifecycle + resume
Codex   ⚠ partial         resume only  (hooks installed but not trusted; start Codex and press t in its hooks panel)
Pi      ✓ full            lifecycle + resume
```

Levels: `full` (hooks and resume), `partial` (resume only), `process-only`
(binary found, hooks not installed), `unavailable` (binary not on PATH).

`install` merges Tomo hooks into `~/.claude/settings.json` and
`~/.codex/hooks.json` and writes `~/.pi/agent/extensions/tomo-status.ts`.
Re-run it after moving the `tomo` binary.

### config

```bash
tomo config check
```

Validates `config.toml` and prints one line per issue with a level, a key,
and a message. Exits 2 when any issue is an error. The daemon applies
defaults for anything invalid, so the app still starts.

### hooks

```bash
tomo hooks log [-n 20]
```

Prints the most recent hook runs from `<data dir>/hooks.log`: status,
event, duration, exit code, command, and the last output lines of a failed
run. Hook scripts get these variables: `TOMO_EVENT`, `TOMO_EVENT_JSON`,
`TOMO_WORKTREE_ID`, `TOMO_WORKTREE_PATH`, `TOMO_REPO_PATH`, `TOMO_BRANCH`,
`TOMO_TAGS`, `TOMO_PANE_ID`, `TOMO_AGENT_KIND`, `TOMO_AGENT_STATE`,
`TOMO_SOCKET`, `TOMO_BIN`. See [hooks.md](hooks.md).

## Exit codes

| Code | Meaning                                      |
|------|----------------------------------------------|
| 0    | Success                                      |
| 1    | Daemon error or bad arguments; message on stderr |
| 2    | `config check`: at least one error-level issue   |
| 3    | `daemon status`: the daemon is not running   |
