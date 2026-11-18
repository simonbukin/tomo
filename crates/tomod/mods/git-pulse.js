// label: Git pulse
// about: An inspector section: how far the open worktree is from its upstream, and how big its change is.
export default {
  slot: "inspector",
  title: "pulse",
  render(tomo) {
    const g = tomo.worktree?.git;
    if (!g) return { type: "text", text: "no git state yet", tone: "faint" };
    const lines = g.added + g.removed;
    const size = lines === 0 ? "clean" : lines < 50 ? "small" : lines < 400 ? "medium" : "large";
    const row = (label, value, tone) => ({ type: "row", children: [{ type: "text", text: label, tone: "faint" }, { type: "spacer" }, { type: "text", text: value, mono: true, tone }] });
    return {
      type: "col",
      gap: 4,
      children: [
        row("change", `${size} · +${g.added} −${g.removed}`, lines ? "muted" : "faint"),
        { type: "meter", value: Math.min(1, lines / 400), tone: lines >= 400 ? "waiting" : "accent" },
        row("files", String(g.files), "muted"),
        row("ahead / behind", g.ahead === null ? "no upstream" : `↑${g.ahead} ↓${g.behind}`, g.behind ? "waiting" : "muted"),
        ...(g.conflicts ? [row("conflicts", String(g.conflicts), "danger")] : []),
      ],
    };
  },
};
