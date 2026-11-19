# Development

This document makes Tomo easy for a coding agent to change. Read it before
you edit.

## Layout

```text
Cargo.toml                 workspace
crates/tomo-proto/         wire types: Call, Event, entities. The contract.
crates/tomod/              daemon
  src/main.rs              startup, single-instance check, signal handling (composition root)
  src/dispatch.rs          addon calls to their addon, every other Call to Daemon::handle (composition root)
  src/daemon.rs            state, the Core Call handler, Seams, tabs/panes, restore
  src/server.rs            socket accept loop, per-connection framing
  src/desktop.rs           the default app and the file manager of this OS (macOS or Linux)
  src/addons/mod.rs        the static addon list, State (per-daemon addon state), seams(), migrate(), start(), the dependency tests (composition root)
  src/addons/towns/        Japan Towns: calls, towns table, seams, dataset and pick
  src/addons/github/       GitHub: pr_status, the gh call, the pull request cache, pr_merged
  src/addons/usage/        provider usage: Claude and Codex adapters, last result, poll, usage_get, notices
  src/addons/actions/      repo Actions: .tomo.toml parser, calls, reload and pane exit seams
  src/addons/runtime/      runtime endpoints: the lsof scan, endpoint rules, runtime_list, endpoint activity
  src/machines.rs          other machines: the SSH line, its states, call routing (docs/machines.md)
  src/remote.rs            the mirror of another machine and the id prefix rewrite
  src/store.rs             SQLite schema and queries
  src/pty.rs               PTY spawn, scrollback buffer, query stripping
  src/layout.rs            pure split-tree operations
  src/git.rs               git child processes and porcelain parsers
  src/trail.rs             the branches and commit subjects of a worktree, from its HEAD reflog
  src/procs.rs             process table, ownership, aggregation
  src/monitor.rs           periodic poll: cwd, titles, heuristics, resources
  src/agents.rs            authority merge, shell quoting
  src/providers/           one module for each agent provider: flags, hook table, detection, env markers, launch files, install, health, sessions
  src/watch.rs             Git directory and addon worktree file watcher, discovery trigger
  src/config.rs            config.toml, defaults, paths
  src/events.rs            hook envelopes, hook processes, the archive gate
crates/tomo-cli/           `tomo` binary
  src/main.rs              clap definitions and command handlers
  src/client.rs            socket client, daemon autostart
  src/print.rs             human output
app/                       Tauri client
  src-tauri/src/lib.rs     socket bridge, `rpc` command, daemon autostart, host composition root (addon modules)
  src/generated/           TypeScript types generated from tomo-proto; do not edit
  src/types.ts             re-exports src/generated plus view-only types
  src/api.ts               invoke wrapper, event pump, pane output fan-out
  src/store.ts             state, event reducer, selectors
  src/actions.ts           every user action; the palette and keys call these
  src/keys.ts              keybinding parse and match
  src/*.tsx                views
  src/addons/index.ts      the builtins list (composition root)
  src/addons/types.ts      the Addon type: the slots that addons fill
  src/addons/towns/        Japan Towns view, ceremony, create field, state, CSS, data
  src/addons/github/       pull request inspector section, rail marker, NOW signal, repo avatar, prs state
  src/addons/usage/        usage meters, bucket popover, diagnostics section, state
  src/addons/actions/      Action topbar buttons, menu items, palette entries, shortcuts, state
  src/addons/runtime/      endpoint state, the header popover, source marks and menu items, NOW signal
integrations/pi/           Pi extension source, embedded into tomod
docs/                      this documentation
scripts/install.sh         release build and install
```

## Branches

- `main` is the base. It has Core, the client, the addon seams, and three
  built-in addons: Actions, Runtime, and GitHub.
- `simon-main` is the author's own Tomo: the base, three more addons (Towns,
  Linear, and Usage), and a personal config. It is a worked example.

Changes flow one way: from `main` into `simon-main`, never back. `simon-main`
merged the `main` commit that left these addons out, and it kept its own
files in that merge. So a later merge from `main` never removes them. A change
to a composition root can conflict; keep both sides.

Put each change where its code lives:

| The change touches | Branch from | Lands on |
|---|---|---|
| Core, the client, or the seams | `main` | `main`, then merge `main` into `simon-main` |
| An addon or the personal config only | `simon-main` | `simon-main` |
| Both | `main` for the core part | `main`, then the addon part on `simon-main` after the merge |

A core fix gets a core test on `main`, even when an addon found the bug. A test
that needs an addon goes with the addon on `simon-main`.

The steps for a core fix:

```bash
git switch -c fix/<name> main        # fix, add a core test
cargo test --workspace && pnpm --dir app test
git switch main && git merge --ff-only fix/<name>
git switch simon-main && git merge main
cargo test --workspace && pnpm --dir app test
scripts/install.sh                   # the installed app is always simon-main
```

For an addon fix, start at `git switch -c fix/<name> simon-main` and merge back
into `simon-main`. Every commit is signed; do not skip signing.

## Build, run, test

The daemon builds libghostty-vt from source, so `zig` 0.17 must be on your
PATH (`brew install zig`). To build without it, use
`cargo build --no-default-features --features rio`; the daemon then keeps
its screens with Rio, and reads no OSC 7501 reports. Do not build both
features: each links its own copy of simdutf.

```bash
cargo test                       # Rust unit tests (proto, daemon); fails if app/src/generated is stale
TOMO_WRITE_TYPES=1 cargo test -p tomo-proto   # regenerate app/src/generated from tomo-proto
cargo build                      # debug binaries in target/debug
pnpm --dir app install
pnpm --dir app build             # tsc --noEmit, then vite build
pnpm --dir app test              # vitest
```

A fresh git worktree has no `app/node_modules`, so every client check fails
with "Cannot find package 'vite'". The lockfile is the same, so link the main
checkout instead of a second install, and remove the link before you commit:

```bash
ln -s /path/to/main/checkout/app/node_modules app/node_modules
# checks here
rm app/node_modules
```

Run the app against a scratch data directory so your real state stays
untouched:

```bash
cargo build -p tomod -p tomo-cli
TOMO_DATA_DIR=/tmp/tomo-dev pnpm --dir app tauri dev
```

The dev app finds `target/debug/tomod` and `target/debug/tomo` on its own.
Drive the same daemon from a shell:

```bash
export TOMO_DATA_DIR=/tmp/tomo-dev
target/debug/tomo repo add ~/Projects/something
target/debug/tomo worktree list
```

After you change `tomod`, run `target/debug/tomo daemon stop`. The app
restarts the daemon with the new binary.

Logs: the daemon writes to stderr, which the app and the CLI redirect to
`<data dir>/tomod.log`. Set `RUST_LOG=debug` for more.

### Linux

`tomod` and `tomo` build and run on Linux; the app does not. The build
steps, the systemd unit, and the limits are in
[machines.md](machines.md#linux). Run the daemon tests on one thread:

```bash
cargo test -p tomo-proto -p tomo-cli
cargo test -p tomod -- --test-threads=1
```

In a test binary, each pane holder is a thread, not a process. portable-pty
sets `FD_CLOEXEC` on a new PTY after `openpty` returns. On Linux, a test
that starts a process in that gap gives the PTY to that process, and the PTY
tests fail at random. A real holder is a process of its own, so the daemon
does not have this problem.

The tests also need `python3` and a git identity (`user.name` and
`user.email`). Put each OS difference in one place: `desktop.rs` for the
desktop, `config::default_shell` for the shell, and `system.rs` for the GPU.

## Add a daemon operation end to end

1. **Contract.** Add a variant to `Call` in `crates/tomo-proto/src/lib.rs`.
   Put the payload in a named struct when it has more than three fields and
   derive `TS` on it. Add an `Event` variant when clients must learn about
   the change without asking. Then run
   `TOMO_WRITE_TYPES=1 cargo test -p tomo-proto` to regenerate
   `app/src/generated/`; commit those files. Plain `cargo test` fails while
   they are stale.
2. **Daemon.** Add a match arm in `Daemon::handle` in
   `crates/tomod/src/daemon.rs`. For an addon call, add the arm in
   `crates/tomod/src/dispatch.rs` and the handler in the addon folder
   instead (see [addons.md](addons.md)). Lock `self.lock()` for as short a time as
   possible. Do not hold the lock across `.await`. Persist through `Store`
   and emit with `Daemon::emit`. Add the call to `server::is_slow` when it
   runs Git or anything else that takes more than a few milliseconds.
3. **CLI.** Add a subcommand in `crates/tomo-cli/src/main.rs`, call
   `c.call(Call::…)`, and print through `print.rs` with a `--json` branch.
4. **Frontend.** Import the generated types (`app/src/types.ts` re-exports
   `app/src/generated`). Handle the event in `applyFrame` in
   `app/src/daemonSync.ts`. Expose the action in `app/src/actions.ts` so the
   palette and keybindings get it for free.
6. **Hook event.** If the change is a workflow transition, build a
   `HookEvent` with `events::envelope` and push it to `inner.hook_queue`
   while you hold the lock; `Daemon::handle` flushes the queue after the
   request. Add the name to `HOOK_EVENTS` in `tomo-proto` and to
   `docs/hooks.md`.
5. **Docs.** Add the command to `docs/cli.md`.

## Conventions

- No comments. Choose a better name or a smaller function. A doc comment is
  allowed on a module or on a choice a reader cannot see in the code.
- Pure functions for logic, side effects at the edges. Parsers (`git.rs`),
  tree operations (`layout.rs`), classification (`procs.rs`), and merging
  (`agents.rs`) take values and return values. Tests live next to them.
- The daemon owns behavior. The GUI renders state and calls operations. Do
  not put runtime logic in a React component.
- Every persisted field has a category: authoritative, cached, or
  recoverable. Say which one in `docs/data-model.md` when you add a column.
- Prefer a boring dependency to a clever one. Prefer no dependency to a
  boring one.
- One runnable check per non-trivial piece of logic. No test frameworks
  beyond `cargo test` and vitest.

## UI primitives

Before you implement any menu, dialog, popover, tooltip, select, button, or
command surface, look in `app/src/components/ui/`. Do not hand-roll a
generic interaction primitive. The primitives wrap Base UI and own focus,
keyboard navigation, ARIA roles, portals, collision positioning, outside
click, and Escape. Tomo owns the look through CSS classes and tokens in
`app/src/styles/`. See `docs/ui.md` for the rules and the torture page.

## Where things are decided

| Question                              | Place                                   |
|---------------------------------------|-----------------------------------------|
| Which env vars a pane gets or loses   | `Daemon::pane_env`, `Daemon::inherited_env_to_remove`, `providers::marks_nested_agent` |
| How an agent is launched or resumed   | `providers::launch`, `flags` of the provider |
| What a hook event means               | `providers::hook_outcome`, `hook_outcome` of the provider |
| What one agent provider needs that the others do not | `crates/tomod/src/providers/` (the `Provider` table) |
| Whether a weaker signal may overwrite | `agents::merge`                         |
| What counts as owned or observed      | `procs::classify`                       |
| How a moved worktree keeps its data   | `Daemon::rebind`, called from `Daemon::discover` (gitdir) and `restore_worktree` |
| Which pane gets auto-closed on exit   | `Daemon::on_exit` (exit code 0 only)    |
| Default keybindings                   | `config::default_keybindings`           |
| Which hooks run for an event          | `events::matching_hooks`, `Daemon::dispatch` |
| The only synchronous hook             | `Daemon::gate` (`worktree.before_archive`) |
| How tags are cleaned                  | `normalized_metadata`, called in `MetadataSet` |
| When `github.pr_merged` fires        | `addons::github::model::update`, called in `github::remember` |
| Config validation                     | `config::check`                         |
| Layout mutations                      | `layout::{split,remove,resize,equalize,swap,rotate,insert,move_within,move_to_edge,reorder}`, applied in `moves.rs` |
| Town naming and unlocks               | `addons::towns::{name_worktree, unlock, rebind}`, joined through `Seams` |
| Which addons exist and where they join Core | `addons::seams`, `addons::start`, `dispatch::handle`, `app/src/addons/index.ts` |
| When `gh` runs, and when `pr_changed` and `pr_merged` fire | `addons::github::model::{fresh, update}` |
| When usage fetches and what it warns about | `addons::usage::{get, run, crossings}` |
| What `.tomo.toml` accepts             | `addons::actions::model::parse`         |
| How an action runs, reuses, or stops  | `addons::actions::{run, stop, restart}` |
| What an Action pane exit records      | `addons::actions::exited`, joined through `Seams::pane_exited` |
| What started a pane                   | `PaneState.source`, set by the spawner |
| Whether an archive commits or refuses | `Daemon::archive_checkpoint`            |

## Verification without model tokens

Validate in this order; each step is cheaper than the next:

1. Pure Rust and TypeScript unit tests (`cargo test`, `pnpm --dir app test`).
2. Fake processes: `scripts/fixtures/fake-playwright-tree`,
   `scripts/fixtures/memory-hog`, `scripts/fixtures/cwd-wanderer`.
3. Fake agents and hooks: `scripts/fixtures/fake-agent` speaks the real
   hook protocol through `tomo hook claude`; point `[agents.claude]` at it.
   `scripts/fixtures/fake-provider claude|codex|pi` speaks the protocol of
   each provider. See [agent-integrations.md](agent-integrations.md#test-fixtures).
4. Deterministic harnesses against a scratch daemon:
   `scripts/torture/run-all.sh` (terminal, agents, providers, provenance,
   layout, and the rest) and `scripts/soak/busy.sh <minutes> <report path>`.
   `providers.sh` needs `node`. It sets `HOME` to `$TOMO_DATA_DIR-home`, which
   must be under `/tmp`, so it never touches `~/.claude`, `~/.codex`, or `~/.pi`.
5. Real CLI and TUI programs in a pane (`vim`, `less`, `top`, `fzf`).
6. One short real Claude, Codex, and Pi session each.
7. Daily use.

Never spawn a real agent only to create process activity or a state
transition; the fixtures do that for free. `scripts/perf.sh` records the
daemon numbers listed in `architecture.md`.

## Known limitations

- Agent state comes from hooks and a process heuristic. There is no
  screen-signature detection. An agent without hooks shows `working` or
  `unknown`.
- Codex reports only after `tomo integrations install`, because Codex reads
  hooks from user-level files only.
- The daemon reloads `config.toml` when the file changes and sends
  `config_changed`, so the theme, the terminal font, and keybindings apply at
  once. A terminal that is already open keeps its shell.
- The GUI keeps the layouts of the last tabs it showed mounted (at most
  eight panes), so a switch back to one of them draws nothing new. A tab
  that left that set mounts xterm again and replays up to 1 MB of scrollback.
  This is fast but not free. A full-screen program gets no replay. It
  draws itself again after a size nudge, so its pane is empty for about
  50 ms.
- zsh may print a stray inverse `%` on the first prompt. The shell starts
  at the stored size before the GUI reports its real size.
- Some desktop automation tools deliver keyboard input to the webview but
  not click events. Real clicks work.
- The daemon uses one global mutex. Fine for one user; revisit if a call
  ever holds it for more than a few milliseconds.
