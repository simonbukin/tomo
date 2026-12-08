# Space names

A new space is called `home` or after its folder until someone renames it.
With many spaces open, those names do not tell them apart. The autoname addon
gives each space a short name and an icon that say what its agent works on,
and moves them on as the work changes.

A name or an icon that you set stays yours. Rename the space, or pick an
icon, and the addon stops changing that part. Clear the name to hand it back.

The first daemon with this addon adopts every name and icon that exists at
that moment, so it may change them once. After that, a name you set stays.

## When it asks

After an agent ends a turn (`done` or `idle`), the addon asks Haiku once:

- the first time, right after the first turn ends
- after that, only when a new turn ended since the last ask, and at least 10
  minutes after that ask

It asks for one space at a time. A space with no agent never gets a call.
A space where the name and the icon both belong to you never gets a call.

## What Haiku sees

The current name and icon, the folder, the branch, the kind of agent, the
title of the agent's terminal (Claude Code puts its own session title there),
and the last 40 rows on the agent's screen. The system prompt asks for 1 to 3
lowercase English words, and tells Haiku to keep the current name while it
still fits. Without that, a name changes with every turn.

The screen goes to Anthropic, as the Claude session itself does. For a Codex,
Pi or OpenCode agent, this sends text that otherwise stays with that provider.

## Icons

The call passes a JSON schema whose `icon` is an `enum` of 114 Lucide names
(`ICONS` in `crates/tomod/src/addons/autoname/model.rs`). The model can only
answer with a name from that list, so every icon exists in the app.

The icon moves only with the name. A turn that keeps the name keeps the icon,
so the icon does not flicker between close choices.

## In the app

The daemon sends `worktree_naming` with `naming: true` when it asks, and
with `naming: false` after it saved the answer. A machine sends it on for
its own spaces. The app keeps the ids in `State.naming`, and clears them
with each snapshot.

While a space is in `State.naming`:

- A ring turns around its avatar (`SpaceAvatar`, `data-naming`), in every
  place that shows the avatar.
- The name on its sidebar row and in its header steps back to `--fg-3`.

Then the new name decodes in place (`GlyphText` scramble, 620 ms) and the
new icon pops in (220 ms). An answer that keeps the name only stops the
ring. Under reduced motion the ring holds still and the name changes at
once.

## The call

```bash
claude -p --model haiku --safe-mode --no-session-persistence --tools "" \
  --output-format json --json-schema '<name, icon enum>' --system-prompt '<rules>'   # the prompt on stdin
```

- `--safe-mode` skips your hooks, skills, plugins and CLAUDE.md, so the call
  does not show up as an agent in Tomo.
- `--no-session-persistence` keeps it out of `~/.claude/projects` and out of
  the import list.
- `--tools ""` gives the model no tools.
- It runs in the system temp folder, with a limit of 90 s. A call costs about
  $0.0002 and takes about 2 s.
- It uses the `claude` on the daemon's PATH and its login. A machine without
  `claude`, or a failed call, changes nothing. The space waits 10 minutes and
  then tries again.

## State

The `autoname` table keeps, for each space, the name and the icon that the
addon last wrote (or adopted), and the time it last asked. The name and the icon tell the
addon whether the person changed them since. The time drives the 10 minutes.
The rows follow a space that gets a new id (`worktree_rebound`).

In memory, `addons::State.autoname` holds one flag: a call is running.

## Background work

The addon joins `process_polled`: after each process poll (every 2 s with a
subscriber, 15 s without), it reads the table and the agents under the lock,
and starts at most one `claude` process. Each machine names its own spaces.

The reason for the subprocess: the name has to follow what the agent does,
and only a model can read that from the screen.
