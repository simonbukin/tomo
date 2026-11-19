import { ChevronDown, Plus } from "lucide-react";
import type { ReactNode } from "react";
import { dialMachine, focusPane, machineErrorKey, openWorktree } from "./actions";
import { MACHINE_TONE, machineHint, newSpaceOn } from "./sidebarActions";
import { rpcParsed } from "./api";
import { cx, IconButton } from "./components/ui";
import { dotClass } from "./glyphs";
import { RowError } from "./RowError";
import { paneResultSchema } from "./schemas";
import { isOpenSpace, machineOf } from "./spaces";
import { StateMark } from "./StateMark";
import { failToast, getState, toast, useStore } from "./store";
import type { Machine, MachineState } from "./types";
import { latencyMark, MACHINE_STATUS, STATE_TEXT } from "./machineText";

/**
 * One group head of the sidebar: the chevron, the label, what the label needs beside it, and one value at the right.
 * The whole head folds the group. `actions` show on hover in place of the value; `aside` sits before the value.
 */
export function GroupHead({ label, open, onToggle, extra, aside, value, actions, flip, onContextMenu, className }: { label: string; open: boolean; onToggle: () => void; extra?: ReactNode; aside?: ReactNode; value?: ReactNode; actions?: ReactNode; flip?: string; onContextMenu?: (e: React.MouseEvent) => void; className?: string }) {
  return (
    <div className={cx("group-head", className)} data-open={open || undefined} data-flip={flip} onContextMenu={onContextMenu}>
      <button type="button" className="group-toggle" aria-expanded={open} onClick={onToggle}>
        <span className="group-lead">
          <ChevronDown className="group-chev" aria-hidden />
        </span>
        <span className="group-label">{label}</span>
      </button>
      {extra}
      <span className="group-aside">{aside}</span>
      <span className="group-end">
        {value !== undefined && <span className="group-value">{value}</span>}
        {actions && <span className="group-actions">{actions}</span>}
      </span>
    </div>
  );
}

/** A local space to run a terminal in: the one on screen, else the open one used last. */
function localSpace(): string | null {
  const s = getState();
  const active = s.ui.view === "worktree" ? s.ui.activeWorktreeId : null;
  const local = s.worktrees.filter((w) => machineOf(w.id) === null && isOpenSpace(w, active));
  return local.find((w) => w.id === active)?.id ?? [...local].sort((a, b) => (b.last_active_ms ?? 0) - (a.last_active_ms ?? 0))[0]?.id ?? null;
}

/** Runs the fix of a machine in a new terminal tab on this Mac, where the person can answer what it asks. */
async function runFix(command: string[], title: string): Promise<void> {
  const space = localSpace();
  if (!space) {
    toast({ level: "info", title: "Open a space on this Mac first", detail: `Then run ${command.join(" ")} there.` });
    return;
  }
  try {
    const r = await rpcParsed("pane_create", paneResultSchema, { worktree_id: space, tab_id: null, cwd: null, command, title });
    await openWorktree(space);
    window.setTimeout(() => focusPane(r.pane.id), 80);
  } catch (e) {
    failToast(`Could not start ${title}`)(e);
  }
}

const FIX: Partial<Record<MachineState, { label: string; run: (m: Machine) => void }>> = {
  needs_login: { label: "Log in", run: (m) => void runFix(["ssh", m.target], `ssh ${m.name}`) },
  needs_update: { label: "Update", run: (m) => void runFix(["tomo", "machine", "update", m.name], `update ${m.name}`) },
};

/**
 * What a machine head says beside the name. Connected is the green dot alone. Connecting is the blue Firefly and the
 * word. Every other state is its dot and its word, and the two that the person can fix carry the fix as a link.
 */
export function MachineStatus({ machine: m }: { machine: Machine }) {
  const slow = latencyMark(m);
  return (
    <span className="machine-status" data-tone={MACHINE_TONE[m.state]} title={machineHint(m)}>
      {m.state === "connecting" ? <StateMark mark="working" waking /> : <span className="machine-dot" role="img" aria-label={STATE_TEXT[m.state]} />}
      {m.state !== "connected" && <span className="machine-word">{STATE_TEXT[m.state]}</span>}
      {slow?.slow && <span className="machine-rtt">{slow.text}</span>}
    </span>
  );
}

/** The link that fixes a machine, such as Log in. Null for a state the person cannot fix from here. */
export function MachineFix({ machine: m }: { machine: Machine }) {
  const fix = FIX[m.state];
  return (
    <>
      <RowError worktreeId={machineErrorKey(m.name)} />
      {fix && (
        <button type="button" className="link machine-fix" onClick={() => fix.run(m)}>
          {fix.label}
        </button>
      )}
    </>
  );
}

/** The new space button of a machine head. On hover it takes the place of the count. */
export function NewSpaceHere({ machine: m }: { machine: Machine | null }) {
  const down = !!m && m.state !== "connected";
  return (
    <IconButton label={m ? `New space on ${m.name}` : "New space"} className="group-add" disabled={down} onClick={() => newSpaceOn(m?.name ?? null)}>
      <Plus className="icon" />
    </IconButton>
  );
}

/** The one line under the head of a connected machine with no open space. */
export function MachineEmpty({ machine: m }: { machine: Machine | null }) {
  if (m && m.state !== "connected") return null;
  return (
    <div className="machine-empty">
      No spaces on {m?.name ?? "this Mac"} yet.{" "}
      <button type="button" className="link" onClick={() => newSpaceOn(m?.name ?? null)}>
        New space
      </button>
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
