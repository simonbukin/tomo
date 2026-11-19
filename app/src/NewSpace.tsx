import { useEffect, useMemo, useRef, useState } from "react";
import { z } from "zod";
import { rpcParsed } from "./api";
import { openWorktree } from "./actions";
import { Button, DialogActions, DialogTitle, SkeletonRows } from "./components/ui";
import { ProcessIcon } from "./ProcessIcon";
import { ago } from "./previewModel";
import { scannedSessionSchema, spaceImportedSchema } from "./schemas";
import { agentName, chosenSession, filterSessions, groupByFolder, importableRows, moveSelection, sessionKey, splitFolder } from "./sessionImport";
import { closedSpaces, machineOf } from "./spaces";
import { InlineError } from "./states";
import { useStore } from "./store";
import type { ScannedSession, SpaceImported, Worktree } from "./types";

/** The closed spaces of a machine, newest first; Return opens the first match. */
export function ReopenSpaces({ close, machine }: { close: () => void; machine: string | null }) {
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
      <DialogTitle>Reopen a space</DialogTitle>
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
        <Button variant="ghost" onClick={close}>
          Cancel
        </Button>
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

/** The agent sessions of a machine that Tomo does not run, by folder; picking one resumes it in a new tab. */
export function ImportSession({ close, machine }: { close: () => void; machine: string | null }) {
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
      <DialogTitle>Import a session</DialogTitle>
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
        <Button variant="ghost" onClick={close}>
          Cancel
        </Button>
        <Button variant="default" disabled={!chosen || busy} onClick={() => chosen && void start(chosen)}>
          Import
        </Button>
      </DialogActions>
    </>
  );
}
