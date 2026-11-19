import type { PortForward, RuntimeEndpoint } from "../../generated";
import { machineOf } from "../../spaces";
import type { State } from "../../store";
import type { Id } from "../../types";
import type { SourceKey } from "../types";
import { endpointsOf, forwardsOf } from "./state";

/** The address of the endpoint on its own machine. For a space of another machine, use `endpointLink`. */
export const endpointUrl = (e: RuntimeEndpoint): string => `${e.protocol === "tcp" ? "http" : e.protocol}://${e.host}:${e.port}`;

export const httpEndpoints = (list: RuntimeEndpoint[]): RuntimeEndpoint[] => list.filter((e) => e.protocol !== "tcp");

/** True when `HEAD /` answered below 400: the port serves a page, not only an API or a 404 such as a devtools server. */
export const servesPage = (e: RuntimeEndpoint): boolean => e.protocol !== "tcp" && (e.status == null || e.status < 400);

const rank = (e: RuntimeEndpoint): number => (servesPage(e) ? 0 : e.protocol !== "tcp" ? 1 : 2);

/** The endpoints of one worktree as people want them: pages first, then other HTTP, then plain TCP, each by port. */
export const byRank = (list: RuntimeEndpoint[]): RuntimeEndpoint[] => [...list].sort((a, b) => rank(a) - rank(b) || a.port - b.port);

/** The same words as `RuntimeEndpoint::summary` in the daemon: `page 200`, `http 404`, `checking`, or `tcp`. */
export function endpointSummary(e: RuntimeEndpoint): string {
  if (e.protocol === "tcp") return e.probing ? "checking" : "tcp";
  if (e.status == null) return "http";
  return `${e.status < 400 ? "page" : "http"} ${e.status}`;
}

/** The daemon labels an endpoint with the source of its pane. */
export const endpointLabel = (e: RuntimeEndpoint): string => e.label ?? e.process;

export const ofSource = (list: RuntimeEndpoint[], source: SourceKey): RuntimeEndpoint[] => list.filter((e) => e.source?.kind === source.kind && e.source.id === source.id);

/** True for an endpoint in a space of another machine: `localhost` there is not this Mac. */
export const isRemote = (e: RuntimeEndpoint): boolean => machineOf(e.worktree_id) !== null;

export const forwardOf = (s: State, e: RuntimeEndpoint): PortForward | null => {
  const machine = machineOf(e.worktree_id);
  return forwardsOf(s).find((f) => f.machine === machine && f.remote_port === e.port) ?? null;
};

/** The forwards that a space asked for whose port has no endpoint now. Each still holds a port here until it stops. */
export const strayForwards = (forwards: readonly PortForward[], endpoints: readonly RuntimeEndpoint[], worktreeId: Id): PortForward[] =>
  forwards.filter((f) => f.worktree_id === worktreeId && !endpoints.some((e) => e.port === f.remote_port));

/** The address that opens on this Mac. A port of another machine has one only while its forward is on. */
export const endpointLink = (s: State, e: RuntimeEndpoint): string | null => (isRemote(e) ? (forwardOf(s, e)?.url ?? null) : endpointUrl(e));

/** The host of an SSH target such as `me@studio` or `ssh://me@studio:22`. */
export function targetHost(target: string): string {
  const host = target.replace(/^ssh:\/\//, "").split("@").pop() ?? target;
  return host.startsWith("[") ? host.slice(0, host.indexOf("]") + 1) : host.split(":")[0];
}

/**
 * The address of the machine itself, for a server there that listens on all addresses. It is not a secure context
 * (no service worker, no `crypto.subtle`, and a login can refuse it), so it is only a copy item, never the main link.
 */
export function directUrl(s: State, e: RuntimeEndpoint): string | null {
  const machine = machineOf(e.worktree_id);
  const target = machine && e.all_interfaces ? s.machines.find((m) => m.name === machine)?.target : undefined;
  return target ? `http://${targetHost(target)}:${e.port}` : null;
}

export function forwardText(f: PortForward | null): string {
  if (!f) return "not on this Mac";
  if (f.state === "on") return f.local_port === f.remote_port ? `on this Mac :${f.local_port}` : `on this Mac :${f.local_port}, :${f.remote_port} is in use here`;
  if (f.state === "starting") return "forward starts";
  if (f.state === "waiting") return "forward waits for the line";
  return `forward failed: ${f.problem ?? "no reason"}`;
}

/** The best HTTP endpoint of a worktree, a page before a 404: the "Open App" link of an item without a URL. */
export const primaryEndpoint = (s: State, worktreeId: Id): RuntimeEndpoint | null => httpEndpoints(byRank(endpointsOf(s, worktreeId)))[0] ?? null;

export function appUrl(s: State, worktreeId: Id): string | null {
  const e = primaryEndpoint(s, worktreeId);
  return e ? endpointLink(s, e) : null;
}

/** What the one action of a port row does: open it here, forward it first, or say how its forward stands. */
export type PortAction = { kind: "open"; url: string } | { kind: "forward" } | { kind: "connecting" } | { kind: "failed"; why: string } | { kind: "none" };

/** One port as the panel and the top bar list it: the number, what serves it, where, and one action. */
export interface PortLine {
  port: number;
  label: string;
  /** The process when the label names something else, such as `pnpm dev` beside `vite`. */
  process: string | null;
  /** The machine of a port that is not on this Mac, and whether its forward reaches this Mac. */
  remote: { machine: string; forwarded: boolean } | null;
  action: PortAction;
}

function portAction(s: State, e: RuntimeEndpoint): PortAction {
  if (e.protocol === "tcp") return { kind: "none" };
  if (!isRemote(e)) return { kind: "open", url: endpointUrl(e) };
  const f = forwardOf(s, e);
  if (!f) return { kind: "forward" };
  if (f.state === "on" && f.url) return { kind: "open", url: f.url };
  return f.state === "failed" ? { kind: "failed", why: forwardText(f) } : { kind: "connecting" };
}

export function portLine(s: State, e: RuntimeEndpoint): PortLine {
  const label = endpointLabel(e);
  const machine = machineOf(e.worktree_id);
  return {
    port: e.port,
    label,
    process: e.process && e.process !== label ? e.process : null,
    remote: machine ? { machine, forwarded: forwardOf(s, e)?.state === "on" } : null,
    action: portAction(s, e),
  };
}
