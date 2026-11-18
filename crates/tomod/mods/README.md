# Tomo mods

Tomo writes this file on every start. A mod is one ES module in this folder:
`<name>.js`, where the name has only lowercase letters, digits, and `-`. Save
the file and Tomo runs the new version at once. Your own mods are on as soon
as they are here. Turn a mod on or off in Settings, under mods.

The first comment lines name the mod and say what it does:

```js
// label: Clock
// about: The time in the status strip.
```

## The module

```js
export default {
  slot: "status",      // "status": the strip at the bottom
                       // "inspector": a section of the right sidebar, for the open worktree
                       // "view": a page, with a button in the left sidebar
  title: "clock",      // the inspector section or the page title
  refreshMs: 15000,    // optional: render again on this timer, not only when the state changes
  render(tomo) {       // return a tree (see below); runs on every change
    return { type: "text", text: "hello" };
  },
  on(action, tomo) {}, // optional: a button with `action` calls this, then Tomo renders again
  count(tomo) {},      // optional, view only: the number on the sidebar button
};
```

A mod runs in a worker. It cannot reach the page, the daemon, or the store. It
gets `tomo` and returns plain objects. A render that takes longer than 250 ms
fails, and Tomo shows the error in place of the mod. Top-level variables keep
their values between renders, so a mod can hold its own state (see focus.js).

## `tomo`

```ts
{
  now: number,                 // ms since the epoch
  scheme: "dark" | "light",
  worktree: Worktree | null,   // inspector: the open worktree
  state: {
    worktrees: Worktree[],
    agents: { pane, worktree, worktreeName, kind, state, message }[],
    attention: { id, worktree, worktreeName, kind, message }[],
  },
}
Worktree = {
  id, name, repo, branch, open: boolean,
  state: "working" | "waiting" | "done" | "idle" | null,   // its most urgent agent
  git: { files, added, removed, ahead, behind, conflicts } | null,
  servers: { port, url, label, process, serves }[],   // ports that its processes listen on
}
```

## The tree

| type | fields |
|---|---|
| `text` | `text`, `tone`, `mono`, `bold`, `size` (`s`, `m`, `l`), `hint` |
| `row`, `col` | `children`, `gap` (px), `align` (`start`, `center`), `grow` |
| `button` | `label` or `children`, then one of: `run` (a command id, for example `new_tab`), `select` (a worktree id), `open` (a URL), `action` (calls `on`); `tone`, `mono`, `hint` |
| `mark` | `state`: an agent state |
| `meter` | `value` from 0 to 1, `tone`, `width` (px) |
| `spacer` | takes the space that is left |

`tone` is `muted`, `faint`, `accent`, `working`, `waiting`, `danger`, or
`success`. Tomo draws the tree with its own components, so a mod follows the
theme. The built-in examples are clock, focus, ports, hello, git-pulse,
needs-you, agent-board, and dirty-trees. A file here with one of those names
replaces it.
