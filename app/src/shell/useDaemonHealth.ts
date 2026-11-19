import { useEffect, useRef, useState } from "react";
import { getState, recordDiagnostic, setState, useStore } from "../store";
import { daemonLine, followHealth, GRACE_MS, initialHealth, nextLineChange, startLine, stepHealth, type DaemonLine, type HealthEvent } from "./daemonHealth";

/** Drives `daemonHealth` from the connection: a short loss is a diagnostic; a long loss also shows in the bottom bar. */
export function useDaemonHealth(): void {
  const connected = useStore((s) => s.connected);
  const model = useRef(initialHealth);
  useEffect(() => {
    const apply = (event: HealthEvent) => {
      const next = stepHealth(model.current, event);
      model.current = next.model;
      if (getState().daemonHealth !== next.model.health) setState({ daemonHealth: next.model.health });
      next.effects.forEach((e) => recordDiagnostic(e.level, "daemon", e.message));
    };
    apply({ type: connected ? "up" : "down", at: Date.now() });
    if (connected) return;
    const timer = window.setTimeout(() => apply({ type: "grace", at: Date.now() }), GRACE_MS);
    return () => window.clearTimeout(timer);
  }, [connected]);
}

/** The daemon line of the bottom bar, kept current as the health changes and as time passes. */
export function useDaemonLine(): DaemonLine {
  const health = useStore((s) => s.daemonHealth);
  const [line, setLine] = useState(() => startLine(health, Date.now()));
  const current = followHealth(line, health, Date.now());
  if (current !== line) setLine(current);
  const wait = nextLineChange(current.model, health, current.now);
  useEffect(() => {
    if (wait === null) return;
    const timer = window.setTimeout(() => setLine((l) => ({ ...l, now: Date.now() })), wait);
    return () => window.clearTimeout(timer);
  }, [wait, current.now]);
  return daemonLine(current.model, health, current.now);
}
