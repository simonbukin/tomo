// label: Dirty trees
// about: A page with every worktree that has uncommitted changes, biggest change first.
export default {
  slot: "view",
  title: "dirty trees",
  count: (tomo) => tomo.state.worktrees.filter((w) => w.git?.files).length,
  render(tomo) {
    const dirty = tomo.state.worktrees.filter((w) => w.git?.files).sort((a, b) => b.git.added + b.git.removed - (a.git.added + a.git.removed));
    if (dirty.length === 0) return { type: "text", text: "Every worktree is clean.", size: "l" };
    const most = Math.max(...dirty.map((w) => w.git.added + w.git.removed), 1);
    return {
      type: "col",
      children: dirty.map((w) => ({
        type: "button",
        select: w.id,
        children: [
          { type: "text", text: w.name, bold: true },
          { type: "text", text: w.repo, tone: "faint" },
          { type: "spacer" },
          { type: "meter", value: (w.git.added + w.git.removed) / most, width: 80 },
          { type: "text", text: `+${w.git.added} −${w.git.removed}`, mono: true, tone: "muted" },
          { type: "text", text: `${w.git.files} files`, mono: true, tone: "faint" },
        ],
      })),
    };
  },
};
