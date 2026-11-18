// label: Clock
// about: The time in the status strip, with the date on hover.
export default {
  slot: "status",
  refreshMs: 15000,
  render(tomo) {
    const now = new Date(tomo.now);
    const time = now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    const date = now.toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" });
    return { type: "text", text: time, mono: true, tone: "muted", hint: date };
  },
};
