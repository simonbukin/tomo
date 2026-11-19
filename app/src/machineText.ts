import type { Status } from "./glyphs";
import type { Machine, MachineState } from "./types";

export const STATE_TEXT: Record<MachineState, string> = {
  connected: "connected",
  connecting: "connecting",
  needs_login: "needs login",
  needs_update: "needs update",
  unreachable: "unreachable",
};

export const MACHINE_STATUS: Record<MachineState, Status> = {
  connected: "done",
  connecting: "working",
  needs_login: "needs",
  needs_update: "needs",
  unreachable: "failed",
};

export function machineTitle(m: Machine): string {
  const about = m.state === "connected" && m.version ? `Tomo ${m.version} on ${m.host_name ?? m.target}` : STATE_TEXT[m.state];
  const rtt = m.state === "connected" && m.rtt_ms != null ? `round trip ${m.rtt_ms} ms` : null;
  return [`${m.name} · ${m.target}`, about, rtt, m.problem].filter(Boolean).join("\n");
}

const RTT_SHOWN_ABOVE_MS = 30;

const RTT_SLOW_ABOVE_MS = 150;

/** The round trip of the line, only when a person can feel it. */
export function latencyMark(m: Machine): { text: string; slow: boolean } | null {
  const rtt = m.state === "connected" ? m.rtt_ms : undefined;
  if (rtt == null || rtt <= RTT_SHOWN_ABOVE_MS) return null;
  return { text: `${rtt} ms`, slow: rtt > RTT_SLOW_ABOVE_MS };
}

/** The collapse key of a machine section in `collapsedRepos`. `null` is this Mac. */
export const machineSectionKey = (name: string | null): string => `machine:${name ?? ""}`;
