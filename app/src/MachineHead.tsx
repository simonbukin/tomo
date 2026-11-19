import { Plus } from "lucide-react";
import { dialMachine, machineErrorKey, removeMachine } from "./actions";
import { RevealButton } from "./components/ui";
import { dotClass } from "./glyphs";
import { openMenu } from "./contextMenu";
import { RowError } from "./RowError";
import { machineOf } from "./spaces";
import { setState, useStore } from "./store";
import type { Machine } from "./types";
import { latencyMark, MACHINE_STATUS, machineTitle, STATE_TEXT } from "./machineText";

const newSpaceOn = (name: string | null) => setState({ dialog: { kind: "new-space", mode: "loose", machine: name } });

/** The plain head over the spaces of one machine. It does not fold. `machine` is `null` for this Mac. */
export function MachineHead({ machine: m, flip }: { machine: Machine | null; flip?: string }) {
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
    <div className="section-label machine-head" data-flip={flip} title={m ? machineTitle(m) : undefined} onContextMenu={menu} data-state={m?.state ?? "here"} data-down={connected ? undefined : ""}>
      {m && <span className={dotClass(MACHINE_STATUS[m.state])} aria-label={STATE_TEXT[m.state]} />}
      <span className="machine-name">{m?.name ?? "this Mac"}</span>
      {m && !connected && <span className="faint">{STATE_TEXT[m.state]}</span>}
      {latency && (
        <span className="faint machine-rtt" data-slow={latency.slow ? "" : undefined}>
          {latency.text}
        </span>
      )}
      {m && <RowError worktreeId={machineErrorKey(m.name)} />}
      <RevealButton label="new space" name={m ? `New space on ${m.name}` : "New space"} className="repo-add" disabled={!connected} onClick={() => newSpaceOn(m?.name ?? null)}>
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
      <span className={dotClass(m ? MACHINE_STATUS[m.state] : "failed")} />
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
