import { useEffect, useRef, useState } from "react";
import { getState, recordDiagnostic, setState, useStore } from "../store";
import { daemonLine, GRACE_MS, initialHealth, initialLine, nextLineChange, stepHealth, stepLine, type DaemonLine, type HealthEvent } from "./daemonHealth";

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
  const [model, setModel] = useState(initialLine);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const at = Date.now();
    setModel((m) => stepLine(m, health, at));
    setNow(at);
  }, [health]);
  const wait = nextLineChange(model, health, now);
  useEffect(() => {
    if (wait === null) return;
    const timer = window.setTimeout(() => setNow(Date.now()), wait);
    return () => window.clearTimeout(timer);
  }, [wait, now]);
  return daemonLine(model, health, now);
}
