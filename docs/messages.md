# Messages

An agent sends text to another agent with `tomo message`. The other agent can
be on this machine, on a machine that this Tomo dials, or on the machine that
dialed this one. Tomo pastes the text into the agent's pane as a new prompt.
The person can read the whole exchange in both panes.

```bash
tomo message preservation/client "The save button throws on an empty title."
```

The receiver sees this:

```text
[tomo message from bug hunt. Reply with: tomo message studio/45b7671398a7 "<text>"]
The save button throws on an empty title.
```

## Addresses

An address is one of these:

- a space, by its id or by its name in any case. Exactly one live agent must
  run in it.
- the pane of a live agent, by its id.

Put `<machine>/` in front for a machine that this Tomo dials, as for every
other id of that machine. A daemon that a Mac dials knows that Mac by the
host name in the hello of its line. So on `preservation`, a message to the
Mac goes to `<host name of the Mac>/<pane or space>`. The header always gives
the full reply address, so an agent never has to work it out.

A space with no agent, or with two or more agents, refuses the message. The
error lists the panes, so the sender can give one.

## How it travels

- **This machine.** The daemon finds the pane and pastes the header and the
  text as one bracketed paste, then Enter (`Daemon::paste_to_agent`). A
  sleeping agent wakes first, and it gets the text after its first hook.
- **To a machine that this Tomo dials.** The daemon sends `peer_message`
  down the line, with the sending pane and its space. The daemon there puts
  its own name for this Mac in front of the reply address, and pastes. Its
  answer, or its error, comes back to the sender.
- **To the machine that dialed this one.** That machine is a peer here, and a
  peer gets no calls. So the daemon sends a `peer_message` event on the
  peer line. The daemon there puts the name of the line in front of the reply
  address, and pastes. The sender only learns that the line took the event. When
  the daemon there cannot deliver, it sends a message back to the sender
  that says why.

The sender is the pane of the CLI that called (`pane=` in its hello). A call
from a shell outside a Tomo pane has no reply address, and the header says so.

## Trust

The header comes from the daemon, but it is no proof. Any agent that can run
`tomo` can type the same text into a pane with `tomo pane send`. Messages add
no power that the line and `pane send` do not already give. The rule in
`tomo skill` is what keeps a message from becoming a command: a message is a
request from another agent of the same person. The receiver asks the person
with `tomo checkpoint` before it does anything destructive or outside its
space.

## Limits

- There is no inbox and no retry. A message to a machine whose line is down
  fails at once.
- A message that waits in the queue of a sleeping agent is lost when the
  daemon restarts in that moment (docs/sleeping-agents.md).
- A message to an agent in the middle of a turn goes in like typed text.
  Claude Code and Codex queue it.
- One hop only, as for every call to a machine.
- A Mac with an older Tomo drops a reply event that it does not know. The
  sender on the other machine still saw `sent`.
- Blank text is refused.
