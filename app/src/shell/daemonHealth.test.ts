import { describe, expect, it } from "vitest";
import { BACK_SHOW_MS, daemonLine, followHealth, GRACE_MS, initialHealth, initialLine, nextLineChange, RETRY_AFTER_MS, startLine, stepHealth, stepLine, type HealthEvent, type HealthModel } from "./daemonHealth";

const run = (events: HealthEvent[], from: HealthModel = initialHealth) =>
  events.reduce(({ model, effects }, e) => {
    const next = stepHealth(model, e);
    return { model: next.model, effects: [...effects, ...next.effects] };
  }, { model: from, effects: [] as ReturnType<typeof stepHealth>["effects"] });

const healthy: HealthModel = { health: "healthy", lostAt: null };

describe("stepHealth", () => {
  it("the first connection is quiet", () => {
    expect(run([{ type: "down", at: 0 }, { type: "up", at: 100 }])).toEqual({ model: healthy, effects: [] });
  });

  it("G: a quick recovery records one diagnostic and never toasts", () => {
    const r = run([{ type: "down", at: 1000 }, { type: "up", at: 2200 }], healthy);
    expect(r.model).toEqual(healthy);
    expect(r.effects).toEqual([{ kind: "diagnostic", level: "info", message: "reconnected after 1.2 s" }]);
  });

  it("a lost connection is reconnecting until the grace period ends", () => {
    expect(stepHealth(healthy, { type: "down", at: 5 })).toEqual({ model: { health: "reconnecting", lostAt: 5 }, effects: [] });
  });

  it("G: a prolonged loss becomes disconnected with one diagnostic and no toast: the bottom bar says it", () => {
    const r = run([{ type: "down", at: 0 }, { type: "grace", at: GRACE_MS }, { type: "down", at: GRACE_MS + 1 }, { type: "grace", at: GRACE_MS * 2 }], healthy);
    expect(r.model.health).toBe("disconnected");
    expect(r.effects).toEqual([{ kind: "diagnostic", level: "error", message: "daemon disconnected" }]);
  });

  it("recovery after disconnected records how long it took", () => {
    const r = run([{ type: "down", at: 0 }, { type: "grace", at: GRACE_MS }, { type: "up", at: 10_000 }], healthy);
    expect(r.model).toEqual(healthy);
    expect(r.effects.slice(1)).toEqual([{ kind: "diagnostic", level: "info", message: "reconnected after 10.0 s" }]);
  });

  it("a daemon that is not there at start is reported once, then connected", () => {
    const r = run([{ type: "grace", at: GRACE_MS }, { type: "up", at: 9000 }]);
    expect(r.effects).toEqual([{ kind: "diagnostic", level: "error", message: "daemon not reachable" }, { kind: "diagnostic", level: "info", message: "connected" }]);
  });

  it("a stale grace timer after recovery does nothing", () => {
    expect(stepHealth(healthy, { type: "grace", at: 1 })).toEqual({ model: healthy, effects: [] });
  });
});

describe("the daemon line of the bottom bar", () => {
  const lost = stepLine(stepLine(initialLine, "reconnecting", 0), "disconnected", GRACE_MS);

  it("says nothing during a short loss, and nothing when it ends", () => {
    const short = stepLine(initialLine, "reconnecting", 0);
    expect(daemonLine(short, "reconnecting", 1000)).toBeNull();
    expect(daemonLine(stepLine(short, "healthy", 2000), "healthy", 2000)).toBeNull();
  });

  it("offers Try again only after a minute of failed tries", () => {
    expect(daemonLine(lost, "disconnected", GRACE_MS)).toEqual({ kind: "lost", retry: false });
    expect(nextLineChange(lost, "disconnected", GRACE_MS)).toBe(RETRY_AFTER_MS - GRACE_MS);
    expect(daemonLine(lost, "disconnected", RETRY_AFTER_MS)).toEqual({ kind: "lost", retry: true });
    expect(nextLineChange(lost, "disconnected", RETRY_AFTER_MS)).toBeNull();
  });

  it("says connected for a moment once the daemon is back, then nothing", () => {
    const back = stepLine(lost, "healthy", 70_000);
    expect(daemonLine(back, "healthy", 70_000)).toEqual({ kind: "back" });
    expect(nextLineChange(back, "healthy", 70_000)).toBe(BACK_SHOW_MS);
    expect(daemonLine(back, "healthy", 70_000 + BACK_SHOW_MS)).toBeNull();
  });

  it("starts a new minute for each new loss", () => {
    const again = stepLine(stepLine(lost, "healthy", 70_000), "reconnecting", 80_000);
    expect(daemonLine(stepLine(again, "disconnected", 84_000), "disconnected", 80_000 + RETRY_AFTER_MS - 1)).toEqual({ kind: "lost", retry: false });
  });
});

describe("followHealth", () => {
  it("keeps the same state for the same health, and steps the model at once for a new one", () => {
    const lost = startLine("disconnected", 0);
    expect(followHealth(lost, "disconnected", 5_000)).toBe(lost);
    const back = followHealth(lost, "healthy", 5_000);
    expect(daemonLine(back.model, "healthy", back.now)).toEqual({ kind: "back" });
  });
});
