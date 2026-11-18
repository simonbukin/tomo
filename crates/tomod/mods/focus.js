// label: Focus timer
// about: A 25 minute focus timer in the status strip. Click to start, click again to stop.
const MINUTES = 25;
let endsAt = null;

export default {
  slot: "status",
  refreshMs: 1000,
  render(tomo) {
    if (endsAt === null) return { type: "button", label: "focus", action: "start", hint: `Start ${MINUTES} minutes of focus` };
    const left = Math.max(0, endsAt - tomo.now);
    if (left === 0) return { type: "button", label: "focus done", tone: "success", action: "stop", hint: "Done. Click to clear." };
    const m = Math.floor(left / 60000);
    const s = Math.floor((left % 60000) / 1000).toString().padStart(2, "0");
    return { type: "button", label: `${m}:${s}`, mono: true, tone: "working", action: "stop", hint: "Stop the timer" };
  },
  on(action, tomo) {
    endsAt = action === "start" ? tomo.now + MINUTES * 60000 : null;
  },
};
