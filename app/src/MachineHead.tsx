import { Plus } from "lucide-react";
import { dialMachine, machineErrorKey, removeMachine } from "./actions";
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
  return [`${m.name} · ${m.target}`, about, m.problem].filter(Boolean).join("\n");
}

const newSpaceOn = (name: string) => setState({ dialog: { kind: "new-space", mode: "loose", machine: name } });

export function MachineHead({ machine: m }: { machine: Machine }) {
  const menu = (e: React.MouseEvent) =>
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
  return (
    <div className="section-label machine-head" title={machineTitle(m)} onContextMenu={menu} data-state={m.state}>
      <span className={dotClass(DOT[m.state])} aria-label={STATE_TEXT[m.state]} />
      <span className="machine-name">{m.name}</span>
      {m.state !== "connected" && <span className="faint">{STATE_TEXT[m.state]}</span>}
      <RowError worktreeId={machineErrorKey(m.name)} />
      <RevealButton label="new space" name={`New space on ${m.name}`} className="repo-add" disabled={m.state !== "connected"} onClick={() => newSpaceOn(m.name)}>
        <Plus className="icon" />
      </RevealButton>
    </div>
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
