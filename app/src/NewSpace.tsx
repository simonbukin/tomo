import { open as pickFolder } from "@tauri-apps/plugin-dialog";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { z } from "zod";
import { useGlide } from "./glide";
import { rpc, rpcParsed } from "./api";
import { openWorktree } from "./actions";
import { Button, DialogActions, DialogTitle, SkeletonRows } from "./components/ui";
import { CreateWorktree } from "./Dialogs";
import { ProcessIcon } from "./ProcessIcon";
import { ago } from "./previewModel";
import { scannedSessionSchema, spaceImportedSchema, worktreeSchema } from "./schemas";
import { agentName, chosenSession, filterSessions, groupByFolder, importableRows, moveSelection, sessionKey, splitFolder } from "./sessionImport";
import { closedSpaces, machineOf } from "./spaces";
import { InlineError } from "./states";
import { failToast, setState, useStore } from "./store";
import type { AgentKind, ScannedSession, SpaceImported, Worktree } from "./types";

export type NewSpaceMode = "loose" | "worktree" | "reopen" | "import";

const MODES: readonly { mode: NewSpaceMode; label: string }[] = [
  { mode: "loose", label: "Loose" },
  { mode: "worktree", label: "Worktree" },
  { mode: "reopen", label: "Reopen" },
  { mode: "import", label: "Import" },
];

const STARTS: readonly { kind: AgentKind | null; label: string }[] = [
  { kind: null, label: "Terminal" },
  { kind: "claude", label: "Claude" },
  { kind: "codex", label: "Codex" },
  { kind: "pi", label: "Pi" },
];

function Segmented<T>({ label, role, options, value, onPick, className }: { label: string; role: "tablist" | "radiogroup"; options: readonly { value: T; label: string; icon?: ReactNode }[]; value: T; onPick: (v: T) => void; className?: string }) {
  const ref = useGlide<HTMLSpanElement>(".seg-active");
  return (
    <span ref={ref} className={`segmented choice-row${className ? ` ${className}` : ""}`} role={role} aria-label={label}>
      <span className="glide" aria-hidden />
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button key={o.label} type="button" role={role === "tablist" ? "tab" : "radio"} aria-selected={role === "tablist" ? on : undefined} aria-checked={role === "radiogroup" ? on : undefined} className={`seg${on ? " seg-active" : ""}`} onClick={() => onPick(o.value)}>
            {o.icon}
            {o.label}
          </button>
        );
      })}
    </span>
  );
}

/** ⌘N: make a loose space, make a worktree of a project, open a closed space again, or resume an agent session. */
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
      {mode === "import" && <ImportSession key={machine ?? ""} close={close} machine={machine} />}
    </>
  );
}

async function startSpace(id: string, agent: AgentKind | null, task: string): Promise<void> {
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
      <Segmented label="Start with" role="radiogroup" options={STARTS.map((s) => ({ value: s.kind, label: s.label, icon: <ProcessIcon agent={s.kind} size={12} className="seg-icon" /> }))} value={agent} onPick={setAgent} />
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

const SCAN_LIMIT = 300;

function onMachine<T>(machine: string | null, method: string, schema: z.ZodType<T>, params: Record<string, unknown>): Promise<T> {
  return machine ? rpcParsed("on_machine", schema, { machine, call: { method, params } }) : rpcParsed(method, schema, params);
}

const scanSessions = (machine: string | null): Promise<ScannedSession[]> =>
  onMachine(machine, "session_scan", z.array(scannedSessionSchema), { limit: SCAN_LIMIT, since_ms: null });

const importSession = (machine: string | null, s: ScannedSession): Promise<SpaceImported> =>
  onMachine(machine, "space_import", spaceImportedSchema, { kind: s.kind, session_id: s.session_id, folder: s.folder });

function ImportSession({ close, machine }: { close: () => void; machine: string | null }) {
  const [found, setFound] = useState<ScannedSession[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let current = true;
    scanSessions(machine)
      .then((l) => current && setFound(l))
      .catch((e: Error) => {
        if (!current) return;
        setFound([]);
        setError(e.message);
      });
    return () => {
      current = false;
    };
  }, [machine]);
  const groups = useMemo(() => groupByFolder(filterSessions(found ?? [], query)), [found, query]);
  const rows = useMemo(() => importableRows(groups), [groups]);
  const chosen = chosenSession(rows, selected);
  const chosenKey = chosen ? sessionKey(chosen) : null;
  useEffect(() => {
    if (chosenKey) list.current?.querySelector(`[data-key="${CSS.escape(chosenKey)}"]`)?.scrollIntoView({ block: "nearest" });
  }, [chosenKey]);
  const start = async (s: ScannedSession) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const done = await importSession(machine, s);
      close();
      await openWorktree(done.worktree.id, done.spawn.pane.id);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  const onKey = (e: React.KeyboardEvent) => {
    const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (step) {
      e.preventDefault();
      setSelected(moveSelection(rows, chosenKey, step));
    } else if (e.key === "Enter" && chosen) {
      e.preventDefault();
      void start(chosen);
    }
  };
  const place = machine ?? "this Mac";
  return (
    <>
      <input autoFocus value={query} placeholder="Filter by folder, title or agent" aria-label="Filter sessions" onChange={(e) => setQuery(e.target.value)} onKeyDown={onKey} />
      <div ref={list} className="reopen-list import-list" role="listbox" aria-label={`Agent sessions on ${place}`}>
        {found === null && <SkeletonRows count={3} className="compact" label="looking for sessions" />}
        {found !== null && groups.length === 0 && !error && (
          <p className="field-note">{found.length === 0 ? `No agent sessions on ${place} that Tomo does not run.` : "No session matches."}</p>
        )}
        {groups.map((g) => {
          const { name, parent } = splitFolder(g.folder);
          return (
            <div key={g.folder} role="group" aria-label={g.folder} className="import-group">
              <div className="import-folder" title={g.folder}>
                <span className="import-name mono">{name}</span>
                <span className="import-parent mono">{parent}</span>
                <span className="import-where">{!g.exists ? "folder gone" : g.spaceId ? "space" : "new space"}</span>
              </div>
              {g.sessions.map((s) => {
                const key = sessionKey(s);
                return (
                  <button
                    key={key}
                    data-key={key}
                    type="button"
                    role="option"
                    aria-selected={key === chosenKey}
                    disabled={!g.exists || busy}
                    className="import-row"
                    title={`${agentName(s.kind)} ${s.session_id}\n${s.turns} turns`}
                    onClick={() => void start(s)}
                  >
                    <ProcessIcon agent={s.kind} size={11} />
                    <span className="import-title">{s.title ?? s.session_id}</span>
                    <span className="import-agent">{agentName(s.kind).toLowerCase()}</span>
                    <span className="import-age">{ago(s.updated_at_ms)}</span>
                  </button>
                );
              })}
            </div>
          );
        })}
      </div>
      {error && <InlineError>{error}</InlineError>}
      <p className="field-note">The agent resumes in a new tab, in the space of the folder. A folder with no space gets a loose space.</p>
      <DialogActions>
        <Button onClick={close}>Cancel</Button>
        <Button variant="default" disabled={!chosen || busy} onClick={() => chosen && void start(chosen)}>
          Import
        </Button>
      </DialogActions>
    </>
  );
}
