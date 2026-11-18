# Machines

A machine is another computer that this Tomo reaches over SSH. Its spaces, tabs, terminals and agents show in
this Tomo's sidebar under its name. They run on that machine.

## Add a machine

1. Make sure that a key login works: `ssh me@studio true` must not ask for a password.
2. Add it: `tomo machine add studio me@studio`, or Settings > machines.
3. Make sure that the machine has Tomo: `tomo machine update studio` copies this Tomo when the other machine has
   the same OS and CPU.

A machine name has 1 to 32 lowercase letters, digits or dashes.

## How it works

- The daemon on this Mac keeps one line to each machine: `ssh -T <target> tomo connect`. `tomo connect` joins its
  stdin and stdout to the daemon there, and starts that daemon when it does not run. The line speaks the same
  protocol as the socket.
- The daemon here mirrors the things of the other daemon (`remote.rs`). Every id of that machine has
  `<name>/` in front here: `studio/83e9…`. A bare id is a thing of this Mac.
- A call with an id of a machine goes down its line without the prefix (`machines.rs`, `route` and `send`). The
  answer comes back with the prefix. `on_machine {machine, call}` sends a call that has no id, such as `space_create` or
  `repo_add`.
- The call goes on the line at once, so the calls of one client keep their order. The wait for the answer runs
  apart, so a slow call on a machine does not stop the other calls of that client.
- The app and the CLI have one connection, to this Mac's daemon. They do not know SSH.
- A search goes to this daemon and to every machine that is connected, each with its own query id on the line.
  The hits of a machine come back to the client that searched, with the machine in `machine`, in the key and in
  the ids. The answer to `search` names the machines that got it, so the app knows which results to wait for. A
  machine that is down is left out at once.
- A machine answers a peer (`tomo-peer` in the hello) with its own things only. Two Macs that add each other do not
  echo.
- The settings, themes, mods, insights, reviews and system stats of a machine stay on that machine.
- The addon part of the mirror is JSON that the addons keep through the `mirror_event` seam. Core does not read it.
- Under the bare key `id`, only a value with the shape of a Tomo id (12 hex digits) gets the prefix. Agent
  session ids, subagent ids and action ids keep their values.
- This side sends a heartbeat every 15 s. A daemon drops a peer that sends nothing for 60 s: its line died without a
  close.

## States

| State | Meaning | What Tomo does |
|---|---|---|
| connecting | The first dial after a good line | Waits for the hello |
| connected | The line is up | Relays calls and events |
| needs login | SSH refused the key, or the host key changed | Dials again after 5 minutes, or on `tomo machine dial` |
| needs update | No Tomo there, or another protocol | The same as needs login |
| unreachable | The line failed or went quiet for 45 s | Dials again after 1, 2, 5, 10, 30, then 60 s |

A line that was up and then dropped dials again after 250 ms. While a machine is not connected, its spaces stay in
the sidebar, and their tabs keep the last screen. A call to the machine fails at once. Tomo does not keep keys for
later.

This Tomo refuses a daemon there that answers with another id than at the first hello: a clone, or another host at
that address. Remove the machine and add it again if the change is correct.

## Files, Finder and editors

Finder and the editor run on this Mac. A file of another machine is on that machine. So, on a space of a machine:

- "Reveal in Finder" becomes "copy path on <machine>". The path is the path there, ready for a terminal there.
- "Open in <editor>" opens the file in the remote mode of the editor (`open_on_machine`): VS Code, Cursor,
  Windsurf and VSCodium get `--remote ssh-remote+<target>`; Zed gets `ssh://<target><path>`. The editor uses
  the same SSH target as the line. Another editor gets a warning, and the path goes to the clipboard.
- A file link in a terminal of that machine opens in Tomo when the file is in the space: Tomo reads it there
  through `fs_read`. Another file opens in the editor as above. The link menu has no "reveal in Finder".
- The file viewer, the editor pane, search hits and the Files list work as on this Mac, through the line.

## Limits

- The other machine must have Tomo of the same protocol. `tomo machine update` copies it only to the same OS and
  CPU.
- One hop only: the machines of a machine do not show.
- The other machine runs `/bin/sh`, and finds `tomo` through the login shell of the user (`-lc`, then `-ilc` for a
  PATH in `.zshrc` or `.bashrc`). A banner, an alias, a profile that reads stdin or hangs (5 s for each probe) do
  not stop the dial; `~/.local/bin/tomo` is the last choice. zsh, bash and sh are tested; fish is not.

## Tests

`TOMO_SSH` names the ssh binary, `TOMO_MACHINE_RETRY_MS` sets every wait between dials, and
`TOMO_MACHINE_SILENCE_MS` sets the silence limit. A fake ssh that runs `tomo connect` with another `TOMO_DATA_DIR`
runs the whole line on one Mac.
