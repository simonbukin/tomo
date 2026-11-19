# Machines

A machine is another computer that this Tomo reaches over SSH. Its spaces, tabs, terminals and agents show in
this Tomo's sidebar under its name. They run on that machine.

## Add a machine

1. Make sure that a key login works: `ssh me@studio true` must not ask for a password.
2. Add it: `tomo machine add studio me@studio`, or Settings > Machines. Settings also shows a Copy prompt that
   hands the whole setup to an agent: check SSH, install tomod, add the machine and confirm it connects.
3. Make sure that the machine has Tomo: `tomo machine update studio` copies this Tomo when the other machine has
   the same OS and CPU.

A machine name has 1 to 32 lowercase letters, digits or dashes.

Settings > Machines lists This Mac and each machine with its state: the round trip of a connected machine,
`needs login` or `needs update` in yellow, `unreachable` in red.

## A new space on a machine

⌘N, or New space in the + menu, opens a space at once, with one terminal in the home folder of the machine you look
at: the machine of the open space, else this Mac. The `+` of a machine head on Home or in the sidebar opens it on
that machine. The app sends `space_create` with no name and no folder through `on_machine`. The space takes the name
of the folder its first terminal is in (`home` at first) and follows it until you rename it.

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
  machine that is down: the search skips it at once. When the search of a machine ends without its last results
  (an error, the end of the line, or a newer search on the same line), this daemon sends the last results, empty,
  so the app does not wait.
- A machine answers a peer (`tomo-peer` in the hello) with its own things only. Two Macs that add each other do not
  echo.
- The settings, themes, insights, reviews and system stats of a machine stay on that machine.
- The addon part of the mirror is JSON that the addons keep through the `mirror_event` seam. Core does not read it.
- Under the bare key `id`, only a value with the shape of a Tomo id (12 hex digits) gets the prefix. Agent
  session ids, subagent ids and action ids keep their values.
- This side sends a heartbeat every 15 s. A daemon drops a peer that sends nothing for 60 s: its line died without a
  close.
- The heartbeat is a `status` call with an id. Its answer gives the round trip of the line. The first one goes right
  after the hello. The machine has the smoothed value in `rtt_ms` (a new sample has a weight of 1/4). The clients
  get `machines_changed` only when the value changes by more than 20 % and more than 1 ms. The machine head in the
  sidebar shows the round trip above 30 ms, in the waiting color above 150 ms.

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

## The line

- The hello of this side has `features`. The daemon there answers with the features that it also has. An older
  Tomo on either side sends or answers none, and the line works as before.
- `resume`: this side keeps the offset of the last output that it relayed for each attached pane, and the session
  id from the hello. A redial to the same session attaches each pane again with `resume`, and gets only the bytes
  that it missed: no reset, and no flicker. After a restart of the daemon there (a new session), when the 1 MB of
  the pane no longer holds the offset, or when a client here attached the pane while the line was down, the pane
  gets a reset and a paint, as before. See docs/architecture.md, "Reattach".
- `binary_output`: pane output from the daemon there comes as a binary frame, not as base64 in a JSON line. A frame
  is `tag | u32 length | body`, big-endian. The body is `u8 id length | pane id | u64 offset | output bytes`. A
  JSON line never starts with a tag byte (0x00 or 0x01), so one reader takes both (`wire.rs`). All other traffic
  stays JSON. `tomo connect` copies bytes, so the frames go through it as they are. The app connection stays JSON.
  When the line falls behind, the output of one pane that waits in the queue goes as one frame (up to 256 KiB).
- `zstd`: only with `binary_output`. The frames go through one zstd stream for each line (tag 0x01), flushed at the
  end of each frame. The stream keeps its context across frames, so a prompt or a redraw that repeats costs little.
- `TOMO_LINE_FEATURES` (a comma list, empty for none) sets the features of a daemon, so a test can act as an older
  Tomo.
- The line and `tomo machine update` share one SSH connection (`ControlMaster=auto`, `ControlPersist=60`). An
  update, and the redial after it, do not dial again. The socket is `<data folder>/ssh/<hash of the target>`, because
  the path of a socket on macOS has at most 103 bytes. A data folder with a longer path gets no sharing.
- A master that died leaves a socket that refuses. ssh then deletes it and dials as before. A line that goes quiet
  (no hello, or no answer for 45 s) deletes the socket before the redial, so a master that hangs on a dead network
  cannot hold the next dial. That master ends on its own.

## Ports

A dev server in a space on another machine listens on that machine. The address `http://localhost:5173` on this
Mac reaches this Mac, where nothing listens. A forward brings the port to this Mac over SSH (`ports.rs`).

- `port_forward {worktree_id, port}` starts a forward and gives `{url, local_port}`. The call stays on this daemon:
  the forward listens here. A space of this Mac needs no forward, and the answer is its own address. Port 0 gives
  `bad_request`, from the daemon and from `tomo port forward 0`.
- The forward goes on the shared SSH connection of the line: `ssh -S <socket> -O forward -L
  localhost:<here>:<host>:<port> <target>`. That needs no new login. The bind address `localhost` keeps the forward
  on the loopback of this Mac (IPv4 and IPv6). Without a bind address, `GatewayPorts yes` in the ssh config of the
  person opens the forward on all addresses. `<host>` is `localhost`, which reaches a server on `127.0.0.1` and one
  on `::1`. When each socket on the port listens on the same address of another interface, such as
  `192.168.1.20`, `<host>` is that address.
- When the line shares no connection (the data folder has a long path), the forward starts its own
  `ssh -N -L`, with the options of the line and `ExitOnForwardFailure=yes`. When that ssh ends, the forward waits
  3 s and starts again.
- The port here is the same port when it is free. Else it is the next free port, and the forward says so in
  `problem`. A port is free when a bind of `127.0.0.1` works and nothing answers on `127.0.0.1` or `::1`. On macOS,
  a server on all addresses does not stop the bind, so the bind alone is not enough. Cookies and OAuth redirects
  that name the port do not work on another port.
- `port_unforward {worktree_id, port}` stops the forward: `ssh -O cancel`, or the end of its own ssh.
  `port_list` gives the forwards. The snapshot has `forwards`, and `ports_changed` gives the whole list after a
  change. A peer does not mirror the forwards of a machine: each daemon has its own.
- When the line drops, each forward of the machine waits, its own ssh ends, and a shared forward gets a cancel. A
  shared master can stay for `ControlPersist`, and its forward would hold the port. After the redial, each forward
  starts again on its last port when that port is free.
- The store keeps the forwards (`port_forwards`), with the pid and the `-L` value of an own ssh. After a restart of
  the daemon, they wait for the line of their machine and then start again. A stop of the daemon ends all of them
  first. After a crash, an own ssh can stay and hold its port. At the next start, the daemon ends that pid, but only
  when its command line is still `ssh ... -N ... -L <the same value>`. A pid that another process has now stays.
  `tomo machine remove` ends the forwards of the machine and forgets them.
- A forward ends when its machine shows no endpoint on its port for 10 minutes while the line is up. The daemon
  checks at each heartbeat of the line (15 s), and a drop of the line starts the 10 minutes again. The store forgets
  the forward, so it does not bind its port again at each redial or at each start of the daemon. A machine without
  `lsof` shows no endpoints, so a forward there (from `tomo port forward`) ends after 10 minutes.
- States: `starting`, `on`, `waiting` (the line is down), `failed` (with `problem`).
- In the app, a port of another machine has "open on this Mac" (forward, then open) as its main action, the state
  of its forward, and "stop forward". The Ports section of the inspector also lists each forward of the space whose
  port has no endpoint now, with "stop forward". The app never links to `localhost` of this Mac before the forward is on. A
  server that listens on all addresses (`all_interfaces`) also has "copy > direct address", such as
  `http://studio:5173`. That address is not a secure context (no service worker, no `crypto.subtle`), OAuth refuses
  a raw IP, and Vite refuses a host name that is not in `server.allowedHosts`. So it is never the main link.
- `TOMO_SSH` names the ssh binary of the forward too, so a test can use a fake ssh.

## Import sessions

Agent sessions that you started outside Tomo stay on the machine where they ran. Import resumes one of them in a
space on that machine. In the app, run `Import an agent session…` in the palette, or `import a session` in the
Reopen section of Home. On the command line, use
`tomo space import --machine <name>`.

- `session_scan {limit, since_ms}` lists the sessions of this machine that no pane runs, newest first. It reads
  the stores of Claude Code (`~/.claude/projects`), Codex (`~/.codex/sessions`), Pi (`~/.pi/agent/sessions`)
  and OpenCode (its SQLite file). Each session has its folder, agent, id, title (or first prompt), last activity,
  and `worktree_id` of the space that holds the folder. The default limit is 200, and the most is 1000.
- The scan stats every session file, and then parses only the newest files until it has the limit. A parse reads
  the first 400 lines of a file. The daemon keeps each parse until the time or the size of the file changes, so a
  second scan reads almost nothing. A large `~/.claude` costs one stat for each file.
- `space_import {kind, session_id, folder}` finds the space and resumes the session in one call. The space is the
  deepest worktree that holds the folder, else a loose space at the folder. When there is none, it makes a loose
  space at the folder. The agent starts in the folder of the session, in a new tab. A session that a pane runs
  already gives a conflict. A folder that is gone gives an error.
- A loose space at a parent folder does not hold a session. If it did, a loose space at the home folder would
  hold every session.
- Both calls go to a machine through `on_machine` with no extra code. The agent id is under `session_id`, not
  under `id`, so the id rewrite keeps it. `worktree_id` gets the prefix of the machine.
- A machine with an older Tomo does not know these calls, and the list shows its error.

## Predictive echo

A terminal of another machine can show a typed key before its echo comes back, as mosh does. The app does this
(`predictiveEcho.ts` is the model, `echoLayer.ts` draws it). The keys that go to the program do not change.

- `[terminal] predictive_echo`: `off`, `auto` (the default) or `always`. With `auto`, the app predicts only when
  `rtt_ms` of the machine is above 60 ms. A pane of this Mac never predicts.
- Only on the normal screen. On the alternate screen of a full-screen program, the app does not predict.
- A printable key shows at the cursor, underlined. Backspace and the left and right arrows move the guessed cursor.
  The echo from the program confirms a guess, and the overlay goes away.
- Enter, a control key, a paste and every other key end the epoch. The keys of a new epoch show only after the
  program echoed one of them. So a password prompt after Enter never shows a typed key.
- A guess that has no echo after 2 round trips (250 ms or more) stops prediction for the pane until the next Enter.
- A wrong echo, or output that moves the cursor to another row, removes all guesses.
- `#echo-lab` on the Vite dev server shows a fake machine with a round trip of 150 ms.

## Files, Finder and editors

Finder and the editor run on this Mac. A file of another machine is on that machine. So, on a space of a machine:

- "Reveal in Finder" becomes "copy path on <machine>". The path is the path there, ready for a terminal there.
- "Open in <editor>" opens the file in the remote mode of the editor (`open_on_machine`): VS Code, Cursor,
  Windsurf and VSCodium get `--remote ssh-remote+<target>`; Zed gets `ssh://<target><path>`, with each segment of
  the path percent-encoded. The editor uses
  the same SSH target as the line. Another editor gets a warning, and the path goes to the clipboard.
- A file link in a terminal of that machine is a path there. Tomo checks that the file exists on that machine, and
  `~/` is the home folder there. The link opens in Tomo when the file is in the space: Tomo reads it there
  through `fs_read`. Another file opens in the editor as above. The link menu has no "reveal in Finder".
- The file viewer, the editor pane, search hits and the Files list work as on this Mac, through the line.

## Limits

- The other machine must have Tomo of the same protocol. `tomo machine update` copies it only to the same OS and
  CPU.
- One hop only: the machines of a machine do not show.
- The other machine runs `/bin/sh`, and finds `tomo` through the login shell of the user (`-lc`, then `-ilc` for a
  PATH in `.zshrc` or `.bashrc`). A banner, an alias, a profile that reads stdin or hangs (5 s for each probe) do
  not stop the dial; `~/.local/bin/tomo` is the last choice. The tests cover zsh, bash and sh, but not fish.

## Linux

A Linux machine runs `tomod` and `tomo`, without the app. Tomo builds and runs on Ubuntu 24.04, on x86_64 and on
aarch64. A Mac reaches it as a machine, the same as another Mac.

### Build on the Linux machine

```bash
sudo apt install build-essential git curl xz-utils lsof
curl -sSf https://sh.rustup.rs | sh
. "$HOME/.cargo/env"
mkdir -p ~/.local/opt ~/.local/bin
curl -sSfL "https://ziglang.org/download/0.17.0/zig-$(uname -m)-linux-0.17.0.tar.xz" | tar -xJ -C ~/.local/opt
export PATH="$HOME/.local/opt/zig-$(uname -m)-linux-0.17.0:$PATH"
cargo build --release -p tomod -p tomo-cli
install -m 755 target/release/tomo target/release/tomod ~/.local/bin/
```

The `ghostty` feature needs zig 0.17. To build without zig, add `--no-default-features --features rio`.

### Build on a Mac for an x86_64 server

Build in an Ubuntu 24.04 aarch64 container, and cross-compile to x86_64. Do not build in an amd64 container on Apple
silicon: Rosetta cannot run the x86_64 zig ("rosetta error: bss_size overflow"). The container needs these parts, in
addition to the parts above:

```bash
apt install gcc-x86-64-linux-gnu libc6-dev-amd64-cross
rustup target add x86_64-unknown-linux-gnu
export CARGO_TARGET_X86_64_UNKNOWN_LINUX_GNU_LINKER=x86_64-linux-gnu-gcc
export CC_x86_64_unknown_linux_gnu=x86_64-linux-gnu-gcc AR_x86_64_unknown_linux_gnu=x86_64-linux-gnu-ar
cargo build --release --target x86_64-unknown-linux-gnu -p tomod -p tomo-cli
```

The binaries are in `target/x86_64-unknown-linux-gnu/release/`. They need glibc 2.39 or newer, which Ubuntu 24.04
has. Copy them to `~/.local/bin` on the server.

### Start the daemon at boot

A systemd user service starts `tomod` at boot. Put this unit in `~/.config/systemd/user/tomod.service`:

```ini
[Unit]
Description=Tomo daemon

[Service]
ExecStart=%h/.local/bin/tomod
Restart=always
RestartSec=1
RestartPreventExitStatus=3
KillMode=process

[Install]
WantedBy=default.target
```

```bash
systemctl --user daemon-reload
systemctl --user enable --now tomod
loginctl enable-linger "$USER"     # start the user services at boot, before a login
journalctl --user -u tomod         # the log of the daemon
```

- `KillMode=process` makes a stop end only `tomod`. The pane holders stay in the service, and the next `tomod`
  attaches them again. Without it, every stop and restart of the service ends all panes.
- To change the binaries from a Mac: `tomo machine update <name> --from <folder with the Linux build>`. It copies
  them, stops the daemon there, and systemd starts the new one after 1 s. The panes stay alive in their holders.
- systemd starts the daemon again after any stop. When `tomo` or `tomo connect` finds no daemon and the unit exists,
  it asks systemd to start it, so the daemon always runs in the service.
- A daemon that finds another daemon on the same data folder exits with code 3. The unit does not restart on that
  code, so the two cannot start each other in a loop.
- The data is in `~/.local/share/tomo` (`$XDG_DATA_HOME/tomo` when you set that variable). The socket is
  `tomod.sock` in that folder.
- A pane gets the shell in `$SHELL`. When systemd gives no `$SHELL`, Tomo uses the login shell of the user from
  the password database.

### What does not work on Linux

- There is no app. Use a Mac as the client.
- "Reveal in Finder" gives an `unsupported` error: a server has no file manager.
- "Open in editor" runs `editor_command` on the server. When that editor does not start, Tomo tries `xdg-open`. A
  server without a desktop has neither, so the call gives an error or a warning.
- The system stats have CPU and memory, but no GPU figures. Tomo reads the GPU with `ioreg`, which only macOS has.
- Runtime ports need `lsof`.
- `tomo machine update` from a Mac refuses a Linux machine, because the OS is not the same. Copy the binaries by
  hand.

## Tests

`TOMO_SSH` names the ssh binary, `TOMO_MACHINE_RETRY_MS` sets every wait between dials, and
`TOMO_MACHINE_SILENCE_MS` sets the silence limit. A fake ssh that runs `tomo connect` with another `TOMO_DATA_DIR`
runs the whole line on one Mac.
