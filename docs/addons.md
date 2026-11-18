# Addons

An addon is an opinion that uses Core. `main` ships three built-in addons:

- **Actions**: repo buttons from `.tomo.toml`. See [actions.md](actions.md).
- **Runtime**: it finds the ports that your panes listen on. See [runtime.md](runtime.md).
- **GitHub**: pull request status and tags. See [features/github.md](features/github.md).

Each one is in `builtins` in `app/src/addons/index.ts` and in
`crates/tomod/src/addons/mod.rs`. Each one touches only the roots that this
page describes, so you can add your own addon the same way.

More addons live on the
[`simon-main`](https://github.com/simonbukin/tomo/tree/simon-main) branch:
Towns (a collection map that names worktrees), Linear (issue state from
branch names), Usage (Claude and Codex allowances), and Agentation (browser
annotations sent to an agent). `git diff main...simon-main` shows all of it.

## Three questions

Ask these questions about each new piece of code:

1. Is this reality that Tomo observes or keeps alive? Then it is **Core**.
2. Is this how one program shows Tomo to a person? Then it is **Client**.
3. Is this an opinion that uses Core to interpret or compose? Then it is an **Addon**.

Core never imports an addon. Two tests enforce this rule:
`core_does_not_import_addons` in `crates/tomod/src/addons/mod.rs` and
`app/src/addons/boundary.test.ts`.

## The composition roots

An addon joins Tomo in these files only.

| Layer | File | What you add |
|---|---|---|
| Wire | `crates/tomo-proto/src/lib.rs` | `pub mod addons { pub mod <name>; }`, and your `Call`, `Event`, and `Snapshot` fields |
| Daemon | `crates/tomod/src/addons/mod.rs` | `pub mod <name>;`, a field in `State`, your seams in `seams()`, a table in `migrate`, a task in `start` |
| Daemon | `crates/tomod/src/dispatch.rs` | one arm per `Call`, and your fields in the `Snapshot` |
| GUI | `app/src/addons/index.ts` | your `Addon` in `builtins` |
| GUI | `app/src/addons/activity.ts` | the views of your activity kinds: the status, and `since: true` for news on Home |
| GUI host | `app/src-tauri/src/lib.rs` | Tauri commands, only if you need the host |
| CLI | `crates/tomo-cli/src/main.rs` | a subcommand, if you want one |

After a change to the wire types, run `TOMO_WRITE_TYPES=1 cargo test -p
tomo-proto` and `pnpm --dir app gen:schemas`.

## Daemon seams

`Seams` in `crates/tomod/src/daemon.rs` lists the places where Core calls an
addon:

- `worktree_namer`: names the directory of a new worktree.
- `worktree_created`, `worktree_rebound`: run after a create, a move, or a restore.
- `worktree_files`: a file in each worktree root that the addon reads, such as `.tomo.toml`.
- `pane_exited`: runs when a pane process exits.
- `process_polled`: runs after each process poll.
- `hook_events`: the names of the hook events that the addon fires, so that a
  hook in `config.toml` can name them. The addon puts its own data on the
  event under its own key in `HookEvent.addons`, for example `"action": { "id", "label" }`.

Addon state lives in `addons::State`, under the same lock as Core state. Use
`addons::state(inner)` and `addons::state_mut(inner)` to reach it.

## GUI slots

`Addon` in `app/src/addons/types.ts` lists every slot, with one comment each:

- `views`: a whole view with its own sidebar entry.
- `inspectorSections`, `gitDetail`, `gitMarker`: the right inspector.
- `worktreeLinks`, `appLines`, `branchMark`: links, app lines, and marks on worktree rows and cards.
- `repoAvatar`: the image before a repo name.
- `worktreeNameField`: a field in the create-worktree dialog.
- `topbar`, `worktreeMenu`, `paletteEntries`, `commands`, `shortcuts`: actions.
- `searchSources`: groups in the palette search. See [search.md](search.md).
- `bottomItem`, `diagnosticsSection`: the bottom strip and the diagnostics report.
- `apps`, `appUrl`, `paneSource`, `sourceMark`, `sourceMenu`: running apps and panes that an addon starts. Home counts the apps of a space from `apps`.
- `homeSections`, `homeSince`: sections of Home after the spaces, and lines for its "since you left" summary.
- `onSnapshot`, `onFrame`, `mount`: read daemon state and events.

On `main`, no built-in addon fills `views`, `commands`, `inspectorSections`,
`worktreeNameField`, `bottomItem`, `diagnosticsSection`, or
`mount`. They stay as extension points. On `main`, no addon fills the
`worktree_namer` seam either, so a new worktree needs a branch or a path.

## A small first addon

1. Make `app/src/addons/<name>/index.ts` that exports an `Addon` with an `id`,
   a `label`, a `description`, and one slot, for example `inspectorSections`.
2. Add it to `builtins` in `app/src/addons/index.ts`.
3. Run the app. Settings lists it under addons.
4. When it needs data that the daemon has not got, add a `Call` and a daemon
   module, as in the table above.

Keep the addon's CSS beside it and import it from `app/src/styles/index.css`.
Use the tokens in `app/src/styles/tokens.css`, so that a theme restyles it.

## Make an addon and reload it while it runs

Put the GUI part in `app/src/addons/<name>/`: `index.ts` exports the
`Addon`, and each component goes in its own `.tsx` file. Add the addon to
`builtins` in `app/src/addons/index.ts`. Start the app in development:

```bash
cargo build -p tomod -p tomo-cli
TOMO_DATA_DIR=/tmp/tomo-dev pnpm --dir app tauri dev
```

`tauri dev` starts Vite (`pnpm dev`). Vite sends each saved file to the
window, and React Fast Refresh swaps it in place:

- A component file (`.tsx`) of an addon or of the shell, for example
  `Sidebar.tsx`, `Tabs.tsx`, or `Dialogs.tsx`: the component changes, and
  the window keeps its state.
- A model file (`.ts`), for example `state.ts` or `model.ts` of an addon:
  the modules that import it run again, and the store keeps its data.
- A stylesheet: the styles change at once.

Two rules keep this true. Obey them in addon code and in the shell:

1. A `.tsx` file exports only components. Put a function, a hook, a
   constant, or a context in a `.ts` file beside it. Fast Refresh cannot
   swap a `.tsx` file that exports something else, so the window reloads.
2. `app/src/store.ts` imports no addon, and no module that imports an
   addon. The store holds the state. If an addon edit runs `store.ts` again,
   the window loses its state. `daemonSync.ts` applies the snapshot and the
   events, and `bindings.ts` adds the addon shortcuts, so that `store.ts`
   stays out of the addon import chain.

Vite prints `hmr invalidate ... Could not Fast Refresh` when a file breaks
rule 1, and `page reload` when the window reloads.

Some changes need more than a save:

- An edit to `store.ts` or `main.tsx` reloads the window.
- An addon reads the snapshot only when the window connects. After you add
  an addon to `builtins`, restart `tauri dev`.
- A change to the daemon part of an addon (`crates/tomod/src/addons/`) or to
  the wire types needs a new daemon. Run `cargo build -p tomod`, then
  `target/debug/tomo daemon stop` with the same `TOMO_DATA_DIR`. The app
  starts the new daemon.
- A change to the Tauri host (`app/src-tauri`) rebuilds and restarts the app.
