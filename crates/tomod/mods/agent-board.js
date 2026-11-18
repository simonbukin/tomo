// label: Agent board
// about: A page with every agent in four columns: needs you, working, done, and idle.
const COLUMNS = [
  ["waiting", "needs you"],
  ["working", "working"],
  ["done", "done"],
  ["idle", "idle"],
];

export default {
  slot: "view",
  title: "agent board",
  render(tomo) {
    const column = ([state, title]) => {
      const agents = tomo.state.agents.filter((a) => a.state === state);
      return {
        type: "col",
        grow: true,
        children: [
          { type: "row", children: [{ type: "mark", state }, { type: "text", text: title, bold: true }, { type: "text", text: String(agents.length), tone: "faint", mono: true }] },
          ...agents.map((a) => ({
            type: "button",
            select: a.worktree,
            children: [{ type: "col", children: [{ type: "text", text: a.worktreeName }, { type: "text", text: a.message ?? a.kind, tone: "faint" }] }],
          })),
        ],
      };
    };
    return { type: "row", gap: 16, align: "start", children: COLUMNS.map(column) };
  },
};
