import type { DaemonHealth } from "../store";
import type { DiagnosticLevel } from "../types";

/** How long a lost connection may stay lost before Tomo calls it disconnected and the bottom bar says so. */
export const GRACE_MS = 4000;

export type HealthEvent = { type: "up" | "down" | "grace"; at: number };

export interface HealthModel {
  health: DaemonHealth;
  /** When the connection was lost. `null` before the first connection. */
  lostAt: number | null;
}

export type HealthEffect = { kind: "diagnostic"; level: DiagnosticLevel; message: string };

export const initialHealth: HealthModel = { health: "reconnecting", lostAt: null };

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

export function stepHealth(model: HealthModel, event: HealthEvent): { model: HealthModel; effects: HealthEffect[] } {
  const same = { model, effects: [] };
  switch (event.type) {
    case "down":
      return model.health === "healthy" ? { model: { health: "reconnecting", lostAt: event.at }, effects: [] } : same;
    case "grace":
      if (model.health !== "reconnecting") return same;
      return {
        model: { ...model, health: "disconnected" },
        effects: [{ kind: "diagnostic", level: "error", message: model.lostAt == null ? "daemon not reachable" : "daemon disconnected" }],
      };
    case "up": {
      if (model.health === "healthy") return same;
      const wasDown = model.health === "disconnected";
      const message = model.lostAt != null ? `reconnected after ${seconds(event.at - model.lostAt)}` : wasDown ? "connected" : null;
      return { model: { health: "healthy", lostAt: null }, effects: message ? [{ kind: "diagnostic", level: "info", message }] : [] };
    }
  }
}

/** After this long without the daemon, the bottom bar offers "Try again". Before that, Tomo only retries by itself. */
export const RETRY_AFTER_MS = 60_000;

/** How long "connected" stays in the bottom bar after the daemon is back: the scramble, a pause, then the fade. */
export const BACK_SHOW_MS = 2400;

export interface LineModel {
  /** When the connection was last seen lost, or the app started without one. */
  lostAt: number | null;
  /** The bar said the daemon was lost, so it says when it is back. */
  shown: boolean;
  /** When the daemon came back after the bar said it was lost. */
  backAt: number | null;
}

export const initialLine: LineModel = { lostAt: null, shown: false, backAt: null };

export function stepLine(m: LineModel, health: DaemonHealth, now: number): LineModel {
  if (health !== "healthy") return { lostAt: m.lostAt ?? now, shown: m.shown || health === "disconnected", backAt: null };
  return { lostAt: null, shown: false, backAt: m.shown ? now : m.backAt };
}

/** The line model for the health it last saw, and the time the bar reads it at. */
export interface LineState {
  health: DaemonHealth;
  model: LineModel;
  now: number;
}

export const startLine = (health: DaemonHealth, now: number): LineState => ({ health, model: stepLine(initialLine, health, now), now });

/** Steps the model when the health changed, in the same render as the change; the same state when it did not. */
export const followHealth = (line: LineState, health: DaemonHealth, now: number): LineState =>
  line.health === health ? line : { health, model: stepLine(line.model, health, now), now };

/** What the bottom bar says about the daemon: lost, with "Try again" after a minute; back for a moment; or nothing. */
export type DaemonLine = { kind: "lost"; retry: boolean } | { kind: "back" } | null;

export function daemonLine(m: LineModel, health: DaemonHealth, now: number): DaemonLine {
  if (health === "disconnected") return { kind: "lost", retry: m.lostAt !== null && now - m.lostAt >= RETRY_AFTER_MS };
  if (health === "healthy" && m.backAt !== null && now - m.backAt < BACK_SHOW_MS) return { kind: "back" };
  return null;
}

/** Milliseconds until `daemonLine` changes by time alone, or `null` when only a new health changes it. */
export function nextLineChange(m: LineModel, health: DaemonHealth, now: number): number | null {
  if (health === "disconnected" && m.lostAt !== null && now - m.lostAt < RETRY_AFTER_MS) return m.lostAt + RETRY_AFTER_MS - now;
  if (health === "healthy" && m.backAt !== null && now - m.backAt < BACK_SHOW_MS) return m.backAt + BACK_SHOW_MS - now;
  return null;
}
