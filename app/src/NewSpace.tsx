import { open as pickFolder } from "@tauri-apps/plugin-dialog";
import { useMemo, useState } from "react";
import { useGlide } from "./glide";
import { rpc, rpcParsed } from "./api";
import { openWorktree } from "./actions";
import { Button, DialogActions, DialogTitle } from "./components/ui";
import { CreateWorktree } from "./Dialogs";
import { worktreeSchema } from "./schemas";
import { closedSpaces, machineOf } from "./spaces";
import { InlineError } from "./states";
import { failToast, setState, useStore } from "./store";
import type { AgentKind, Worktree } from "./types";

export type NewSpaceMode = "loose" | "worktree" | "reopen";

const MODES: readonly { mode: NewSpaceMode; label: string }[] = [
  { mode: "loose", label: "Loose" },
  { mode: "worktree", label: "Worktree" },
  { mode: "reopen", label: "Reopen" },
];

const STARTS: readonly { kind: AgentKind | null; label: string }[] = [
  { kind: null, label: "Terminal" },
  { kind: "claude", label: "Claude" },
  { kind: "codex", label: "Codex" },
  { kind: "pi", label: "Pi" },
];

function Segmented<T>({ label, role, options, value, onPick, className }: { label: string; role: "tablist" | "radiogroup"; options: readonly { value: T; label: string }[]; value: T; onPick: (v: T) => void; className?: string }) {
  const ref = useGlide<HTMLSpanElement>(".seg-active");
  return (
    <span ref={ref} className={`segmented choice-row${className ? ` ${className}` : ""}`} role={role} aria-label={label}>
      <span className="glide" aria-hidden />
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button key={o.label} type="button" role={role === "tablist" ? "tab" : "radio"} aria-selected={role === "tablist" ? on : undefined} aria-checked={role === "radiogroup" ? on : undefined} className={`seg${on ? " seg-active" : ""}`} onClick={() => onPick(o.value)}>
            {o.label}
          </button>
        );
      })}
    </span>
  );
}

/** ⌘N: make a loose space, make a worktree of a project, or open a closed space again. */
export function NewSpace({ close, mode: initial = "loose", machine: initialMachine = null }: { close: () => void; mode?: NewSpaceMode; machine?: string | null }) {
  const [mode, setMode] = useState<NewSpaceMode>(initial);
  const [machine, setMachine] = useState<string | null>(initialMachine);
  const machines = useStore((s) => s.machines);
  const places = [{ value: null, label: "This Mac" }, ...machines.filter((m) => m.state === "connected" || m.name === machine).map((m) => ({ value: m.name, label: m.name }))];
  return (
    <>
      <DialogTitle>New space</DialogTitle>
      {places.length > 1 && (
        <>
          <label>Machine</label>
          <Segmented<string | null> label="Machine" role="radiogroup" className="new-space-machines" options={places} value={machine} onPick={setMachine} />
          <label>Kind</label>
        </>
      )}
      <Segmented label="Kind of space" role="tablist" className="new-space-modes" options={MODES.map((m) => ({ value: m.mode, label: m.label }))} value={mode} onPick={setMode} />
      {mode === "loose" && <LooseSpace key={machine ?? ""} close={close} machine={machine} />}
      {mode === "worktree" && <CreateWorktree key={machine ?? ""} close={close} prefill={{}} titled={false} machine={machine} />}
      {mode === "reopen" && <Reopen close={close} machine={machine} />}
    </>
  );
}

export async function startSpace(id: string, agent: AgentKind | null, task: string): Promise<void> {
  if (agent) {
    await rpc("agent_spawn", { kind: agent, worktree_id: id, cwd: null, tab_id: null, split_from: null, resume: null, new_tab: true, extra_args: task.trim() ? [task.trim()] : [] });
  }
  await openWorktree(id);
}

function createSpace(machine: string | null, params: { name: string | null; folder: string | null }): Promise<Worktree> {
  return machine ? rpcParsed("on_machine", worktreeSchema, { machine, call: { method: "space_create", params } }) : rpcParsed("space_create", worktreeSchema, params);
}

function LooseSpace({ close, machine }: { close: () => void; machine: string | null }) {
  const [name, setName] = useState("");
  const [folder, setFolder] = useState("");
  const [agent, setAgent] = useState<AgentKind | null>(null);
  const [task, setTask] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const choose = async () => {
    const picked = await pickFolder({ directory: true, multiple: false, title: "Folder for the space" }).catch(() => null);
    if (typeof picked === "string") setFolder(picked);
  };
  const create = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const w = await createSpace(machine, { name: name.trim() || null, folder: folder.trim() || null });
      close();
      await startSpace(w.id, agent, task).catch(failToast("Could not start the space"));
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  const onEnter = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void create();
    }
  };
  return (
    <>
      <label htmlFor="new-space-name">Name</label>
      <input id="new-space-name" autoFocus value={name} placeholder="side stuff" onChange={(e) => setName(e.target.value)} onKeyDown={onEnter} />
      <label htmlFor="new-space-folder">Folder</label>
      <div className="field-row">
        <input id="new-space-folder" className="mono" value={folder} placeholder="~" onChange={(e) => setFolder(e.target.value)} onKeyDown={onEnter} />
        {!machine && <Button onClick={choose}>Choose…</Button>}
      </div>
      <p className="field-note">
        {machine ? `A full path on ${machine}, or empty for its home folder. ` : ""}Each tab starts here and can go anywhere. With no name, the space is named after the folder.
      </p>
      <label>Start with</label>
      <Segmented label="Start with" role="radiogroup" options={STARTS.map((s) => ({ value: s.kind, label: s.label }))} value={agent} onPick={setAgent} />
      {agent && (
        <textarea aria-label="First message" rows={3} value={task} placeholder="What should it do first? (optional)" onChange={(e) => setTask(e.target.value)} onKeyDown={onEnter} />
      )}
      {error && <InlineError>{error}</InlineError>}
      <DialogActions>
        <Button onClick={close}>Cancel</Button>
        <Button variant="default" disabled={busy} onClick={create}>
          Create
        </Button>
      </DialogActions>
    </>
  );
}

function Reopen({ close, machine }: { close: () => void; machine: string | null }) {
  const all = useStore((s) => s.worktrees);
  const worktrees = useMemo(() => all.filter((w) => machineOf(w.id) === machine), [all, machine]);
  const repos = useStore((s) => s.repos);
  const [query, setQuery] = useState("");
  const closed = useMemo(() => {
    const q = query.trim().toLowerCase();
    return closedSpaces(worktrees).filter((w) => !q || w.name.toLowerCase().includes(q) || (w.branch ?? "").toLowerCase().includes(q)).slice(0, 50);
  }, [worktrees, query]);
  const open = (w: Worktree) => {
    close();
    void openWorktree(w.id);
  };
  const where = (w: Worktree) => (w.kind === "loose" ? "space" : (repos.find((r) => r.id === w.repo_id)?.name ?? ""));
  return (
    <>
      <input autoFocus value={query} placeholder="Filter by name or branch" onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key === "Enter" && closed[0] && open(closed[0])} />
      <div className="reopen-list" role="listbox" aria-label="Closed spaces">
        {closed.length === 0 && <p className="field-note">No closed space matches.</p>}
        {closed.map((w) => (
          <button key={w.id} type="button" role="option" aria-selected={false} className="reopen-row" onClick={() => open(w)}>
            <span className="reopen-name">{w.name}</span>
            <span className="reopen-where">{where(w)}</span>
            {w.kind === "worktree" && <span className="reopen-branch mono">{w.branch}</span>}
          </button>
        ))}
      </div>
      <DialogActions>
        <Button onClick={() => setState({ dialog: null })}>Cancel</Button>
      </DialogActions>
    </>
  );
}
