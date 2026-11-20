import { GitBranch, Search, Terminal } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { z } from "zod";
import { openWorktree, spawnAgent } from "./actions";
import { rpcParsed } from "./api";
import { branchPlan } from "./createWorktree";
import { ago } from "./previewModel";
import { ProcessIcon } from "./ProcessIcon";
import { branchSchema, worktreeSchema } from "./schemas";
import { newSpace } from "./spaceOpeners";
import { SpaceAvatar } from "./SpaceAvatar";
import { cycleStartWith, startGroups, type StartMode, type StartRow } from "./startModel";
import { getState, setState, setUi, useStore } from "./store";
import { KIND_LABEL, START_WITH, type Branch, type StartWith, type Worktree } from "./types";

const START_LABEL: Record<StartWith, string> = { terminal: "Terminal", ...KIND_LABEL };

/** A place opens with what Start with names: a closed one gets it as its first tab, an open one is only shown. */
async function startIn(w: Worktree, startWith: StartWith): Promise<void> {
  if (w.tab_count > 0 || startWith === "terminal") return openWorktree(w.id);
  return spawnAgent(startWith, w.id);
}

function StartWithIcon({ kind }: { kind: StartWith }) {
  return kind === "terminal" ? <Terminal className="icon" aria-hidden /> : <ProcessIcon agent={kind} size={13} />;
}

function RowLead({ row }: { row: StartRow }) {
  if (row.kind === "place") return <SpaceAvatar w={row.worktree} />;
  if (row.kind === "terminal") return <Terminal className="icon start-lead-icon" aria-hidden />;
  return <GitBranch className="icon start-lead-icon" aria-hidden />;
}

/**
 * The Start in screen of a new space: one field over recent places, a new branch per repo and a plain terminal, and the
 * Start with choice under them. Enter starts the selected row, Tab changes Start with, Esc makes a plain space. In a
 * repo's branch mode the field takes a branch name; Esc goes back to the list.
 */
export function StartIn() {
  const worktrees = useStore((s) => s.worktrees);
  const repos = useStore((s) => s.repos);
  const startWith = useStore((s) => s.ui.startWith);
  const configPrefix = useStore((s) => s.config?.branch_prefix ?? "");
  const [at] = useState(() => getState().startAt ?? {});
  const [mode, setMode] = useState<StartMode>(at.repoId ? { kind: "branch", repoId: at.repoId } : { kind: "list" });
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const branchRepo = mode.kind === "branch" ? repos.find((r) => r.id === mode.repoId) : undefined;
  const prefix = branchRepo?.branch_prefix ?? configPrefix;

  useEffect(() => setState({ startAt: undefined }), []);
  useEffect(() => {
    setBranches([]);
    if (mode.kind !== "branch") return;
    let live = true;
    rpcParsed("branch_list", z.array(branchSchema), { repo_id: mode.repoId })
      .then((list) => live && setBranches(list))
      .catch(() => live && setBranches([]));
    return () => {
      live = false;
    };
  }, [mode]);
  useEffect(() => field.current?.focus(), [mode]);

  const groups = useMemo(() => startGroups({ worktrees, repos, query, mode, branches, prefix }), [worktrees, repos, query, mode, branches, prefix]);
  const rows = groups.flatMap((g) => g.rows);
  const at_ = Math.min(selected, Math.max(0, rows.length - 1));

  const switchMode = (next: StartMode) => {
    setMode(next);
    setQuery("");
    setSelected(0);
  };
  const plain = () => void newSpace(at.machine ?? null);
  const create = async (repoId: string, branch: string) => {
    if (busy) return;
    const repo = repos.find((r) => r.id === repoId);
    const plan = branchPlan(branch, branches);
    setBusy(`Creating ${branch}${repo ? ` in ${repo.name}` : ""}`);
    setError(null);
    try {
      const w = await rpcParsed("worktree_create", worktreeSchema, { repo_id: repoId, branch, new_branch: plan.newBranch, start_ref: plan.tracks, path: null, name_hint: null, metadata: null });
      await startIn(w, startWith);
    } catch (e) {
      setError((e as Error).message);
      setBusy(null);
    }
  };
  const run = (row: StartRow | undefined) => {
    if (!row || busy) return;
    if (row.kind === "place") void startIn(row.worktree, startWith);
    else if (row.kind === "branch-in") switchMode({ kind: "branch", repoId: row.repoId });
    else if (row.kind === "create" || row.kind === "existing") void create(row.repoId, row.branch);
    else plain();
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (step) setSelected((at_ + step + rows.length) % Math.max(1, rows.length));
    else if (e.key === "Enter") run(rows[at_]);
    else if (e.key === "Tab") setUi({ startWith: cycleStartWith(startWith, e.shiftKey) });
    else if (e.key === "Escape") {
      if (mode.kind === "branch" && !at.repoId) switchMode({ kind: "list" });
      else plain();
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };

  if (busy) {
    return (
      <div className="start">
        <div className="start-busy" role="status">
          <span className="start-spin" aria-hidden />
          <span className="start-busy-title">{busy}</span>
          <span className="start-busy-note">{startWith === "terminal" ? "A terminal" : START_LABEL[startWith]} starts in it as soon as it is ready.</span>
        </div>
      </div>
    );
  }

  let index = 0;
  return (
    <div className="start">
      <div className="start-inner">
        <div className="start-field" onClick={() => field.current?.focus()}>
          {mode.kind === "branch" ? (
            <>
              <span className="start-chip">
                <GitBranch className="icon" aria-hidden />
                New branch in {branchRepo?.name ?? "repo"}
              </span>
              {!query.includes("/") && <span className="start-prefix mono">{prefix}</span>}
            </>
          ) : (
            <Search className="icon" aria-hidden />
          )}
          <input
            ref={field}
            className={mode.kind === "branch" ? "mono" : undefined}
            aria-label={mode.kind === "branch" ? "Branch name" : "Start in"}
            placeholder={mode.kind === "branch" ? "branch-name" : "Start in a worktree, repo or folder"}
            value={query}
            spellCheck={false}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelected(0);
            }}
            onKeyDown={onKey}
          />
        </div>
        {error && <p className="start-error">{error}</p>}
        <div className="start-list" role="listbox" aria-label="Places">
          {groups.map((g) => (
            <div key={g.label} className="start-group" role="presentation">
              <div className="start-group-label">{g.label}</div>
              {g.rows.map((row) => {
                const i = index++;
                return (
                  <div key={row.key} role="option" aria-selected={i === at_} className="start-row" onMouseMove={() => i !== at_ && setSelected(i)} onClick={() => run(row)}>
                    <span className="start-lead">
                      <RowLead row={row} />
                    </span>
                    <span className="start-label">{row.label}</span>
                    <span className="start-sub mono">{row.sub}</span>
                    <span className="start-side">{row.kind === "place" ? `${row.where} ${ago(row.worktree.last_active_ms ?? 0)}`.trim() : ""}</span>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
        <div className="start-foot">
          <div className="start-with">
            <span className="start-foot-label">Start with</span>
            <div className="start-seg" role="radiogroup" aria-label="Start with">
              {START_WITH.map((k) => (
                <button key={k} type="button" role="radio" aria-checked={k === startWith} className="start-seg-item" onClick={() => setUi({ startWith: k })}>
                  <StartWithIcon kind={k} />
                  {START_LABEL[k]}
                </button>
              ))}
            </div>
          </div>
          <div className="start-keys">
            <span>
              <kbd>↵</kbd>open
            </span>
            <span>
              <kbd>⇥</kbd>start with
            </span>
            <span>
              <kbd>esc</kbd>
              {mode.kind === "branch" && !at.repoId ? "back" : "plain terminal"}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
