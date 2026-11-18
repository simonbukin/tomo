import { open as pickFolder } from "@tauri-apps/plugin-dialog";
import { useMemo, useState } from "react";
import { rpc, rpcParsed } from "./api";
import { openWorktree } from "./actions";
import { Button, DialogActions, DialogTitle } from "./components/ui";
import { CreateWorktree } from "./Dialogs";
import { worktreeSchema } from "./schemas";
import { closedSpaces } from "./spaces";
import { InlineError } from "./states";
import { setState, useStore } from "./store";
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

/** ⌘N: make a loose space, make a worktree of a project, or open a closed space again. */
export function NewSpace({ close, mode: initial = "loose" }: { close: () => void; mode?: NewSpaceMode }) {
  const [mode, setMode] = useState<NewSpaceMode>(initial);
  return (
    <>
      <DialogTitle>New space</DialogTitle>
      <div className="choice-row new-space-modes" role="tablist" aria-label="Kind of space">
        {MODES.map((m) => (
          <button key={m.mode} type="button" role="tab" aria-selected={mode === m.mode} className="choice" onClick={() => setMode(m.mode)}>
            {m.label}
          </button>
        ))}
      </div>
      {mode === "loose" && <LooseSpace close={close} />}
      {mode === "worktree" && <CreateWorktree close={close} prefill={{}} titled={false} />}
      {mode === "reopen" && <Reopen close={close} />}
    </>
  );
}

/** Opens a new space with its first tab: the agent with its first message, or a shell. */
export async function startSpace(id: string, agent: AgentKind | null, task: string): Promise<void> {
  if (agent) {
    await rpc("agent_spawn", { kind: agent, worktree_id: id, cwd: null, tab_id: null, split_from: null, resume: null, new_tab: true, extra_args: task.trim() ? [task.trim()] : [] });
  }
  await openWorktree(id);
}

function LooseSpace({ close }: { close: () => void }) {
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
      const w: Worktree = await rpcParsed("space_create", worktreeSchema, { name: name.trim() || null, folder: folder.trim() || null });
      close();
      await startSpace(w.id, agent, task);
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
        <Button onClick={choose}>Choose…</Button>
      </div>
      <p className="field-note">Each tab starts here and can go anywhere. With no name, the space is named after the folder.</p>
      <label>Start with</label>
      <div className="choice-row" role="radiogroup" aria-label="Start with">
        {STARTS.map((s) => (
          <button key={s.label} type="button" role="radio" aria-checked={agent === s.kind} className="choice" onClick={() => setAgent(s.kind)}>
            {s.label}
          </button>
        ))}
      </div>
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

function Reopen({ close }: { close: () => void }) {
  const worktrees = useStore((s) => s.worktrees);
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
