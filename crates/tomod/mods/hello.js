// label: Hello
// about: The smallest mod: one line in the status strip. Copy it to start your own.
export default {
  slot: "status",
  render(tomo) {
    const open = tomo.state.worktrees.find((w) => w.open);
    return { type: "text", text: open ? `hello from ${open.name}` : "hello", tone: "faint" };
  },
};
