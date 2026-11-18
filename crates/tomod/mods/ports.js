// label: Ports
// about: The servers of the open worktree in the status strip. Click one to open it in the browser.
export default {
  slot: "status",
  render(tomo) {
    const open = tomo.state.worktrees.find((w) => w.open);
    const servers = (open?.servers ?? []).filter((e) => e.serves);
    if (servers.length === 0) return { type: "spacer" };
    return {
      type: "row",
      gap: 8,
      children: servers.map((e) => ({ type: "button", label: `:${e.port}`, mono: true, open: e.url, hint: `${e.label ?? e.process} · ${e.url}` })),
    };
  },
};
