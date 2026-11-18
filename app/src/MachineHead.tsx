import { ChevronDown, ChevronRight, Plus } from "lucide-react";
import { dialMachine, machineErrorKey, removeMachine, toggleRepoCollapsed } from "./actions";
import { RevealButton } from "./components/ui";
import { dotClass, type Status } from "./glyphs";
import { openMenu } from "./MenuHost";
import { RowError } from "./RowError";
import { machineOf } from "./spaces";
import { setState, useStore } from "./store";
import type { Machine, MachineState } from "./types";

const DOT: Record<MachineState, Status> = {
  connected: "done",
  connecting: "working",
  needs_login: "needs",
  needs_update: "needs",
  unreachable: "failed",
};

export const STATE_TEXT: Record<MachineState, string> = {
  connected: "connected",
  connecting: "connecting",
  needs_login: "needs login",
  needs_update: "needs update",
  unreachable: "unreachable",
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

const newSpaceOn = (name: string | null) => setState({ dialog: { kind: "new-space", mode: "loose", machine: name } });

/** The collapse key of a machine section in `collapsedRepos`. `null` is this Mac. */
export const machineSectionKey = (name: string | null): string => `machine:${name ?? ""}`;

/** `machine` is `null` for this Mac. */
export function MachineHead({ machine: m, open }: { machine: Machine | null; open: number }) {
  const key = machineSectionKey(m?.name ?? null);
  const collapsed = useStore((s) => s.ui.collapsedRepos.includes(key));
  const toggle = () => toggleRepoCollapsed(key);
  const menu = (e: React.MouseEvent) =>
    m &&
    openMenu(
      e,
      [
        { label: "dial now", run: () => dialMachine(m.name) },
        { label: "new space here", disabled: m.state !== "connected", run: () => newSpaceOn(m.name) },
        { separator: true },
        { label: "remove machine…", danger: true, run: () => removeMachine(m) },
      ],
      "machine",
    );
  const connected = !m || m.state === "connected";
  const latency = m && latencyMark(m);
  return (
    <div
      className="section-label machine-head"
      role="button"
      tabIndex={0}
      aria-expanded={!collapsed}
      title={m ? machineTitle(m) : undefined}
      onClick={toggle}
      onKeyDown={(e) => {
        if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
          e.preventDefault();
          toggle();
        }
      }}
      onContextMenu={menu}
      data-state={m?.state ?? "here"}
      data-down={connected ? undefined : ""}
    >
      <span className="repo-toggle">{collapsed ? <ChevronRight className="icon chevron" /> : <ChevronDown className="icon chevron" />}</span>
      {m && <span className={dotClass(DOT[m.state])} aria-label={STATE_TEXT[m.state]} />}
      <span className="machine-name">{m?.name ?? "this Mac"}</span>
      {m && !connected && <span className="faint">{STATE_TEXT[m.state]}</span>}
      {latency && (
        <span className="faint machine-rtt" data-slow={latency.slow ? "" : undefined}>
          {latency.text}
        </span>
      )}
      {collapsed && open > 0 && <span className="faint">{open}</span>}
      {m && <RowError worktreeId={machineErrorKey(m.name)} />}
      <RevealButton
        label="new space"
        name={m ? `New space on ${m.name}` : "New space"}
        className="repo-add"
        disabled={!connected}
        onClick={(e) => {
          e.stopPropagation();
          newSpaceOn(m?.name ?? null);
        }}
      >
        <Plus className="icon" />
      </RevealButton>
    </div>
  );
}

export function MachineEmpty({ machine: m }: { machine: Machine }) {
  if (m.state !== "connected") return null;
  return (
    <button type="button" className="machine-empty" onClick={() => newSpaceOn(m.name)}>
      no open spaces · new space
    </button>
  );
}

export function MachineBanner({ worktreeId }: { worktreeId: string }) {
  const name = machineOf(worktreeId);
  const m = useStore((s) => (name ? s.machines.find((x) => x.name === name) : undefined));
  if (!name || m?.state === "connected") return null;
  const state = m ? STATE_TEXT[m.state] : "removed";
  return (
    <div className="checkpoint-banner machine-banner">
      <span className={dotClass(m ? DOT[m.state] : "failed")} />
      <span className="checkpoint-text">
        {name} is {state}
        {m?.problem ? `: ${m.problem}` : ""}. The tabs show their last screen until the line is back.
      </span>
      <RowError worktreeId={machineErrorKey(name)} />
      {m && (
        <button className="link" onClick={() => dialMachine(name)}>
          dial now
        </button>
      )}
    </div>
  );
}
