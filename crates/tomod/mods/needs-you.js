// label: Needs you
// about: A page with every agent that waits for you and every open checkpoint, oldest first. Click to go there.
export default {
  slot: "view",
  title: "needs you",
  count: (tomo) => tomo.state.agents.filter((a) => a.state === "waiting").length + tomo.state.attention.length,
  render(tomo) {
    const waiting = tomo.state.agents.filter((a) => a.state === "waiting");
    const items = [
      ...waiting.map((a) => ({ worktree: a.worktree, where: a.worktreeName, what: a.message ?? `${a.kind} waits for you`, mark: "waiting" })),
      ...tomo.state.attention.map((i) => ({ worktree: i.worktree, where: i.worktreeName, what: i.message, mark: i.kind === "crash" ? "dead" : "waiting" })),
    ];
    if (items.length === 0) return { type: "col", children: [{ type: "text", text: "Nothing needs you.", size: "l" }, { type: "text", text: "Agents that ask a question and open checkpoints show here.", tone: "faint" }] };
    return {
      type: "col",
      children: items.map((i) => ({
        type: "button",
        select: i.worktree,
        children: [{ type: "mark", state: i.mark }, { type: "text", text: i.where, bold: true }, { type: "text", text: i.what, tone: "muted" }],
      })),
    };
  },
};
