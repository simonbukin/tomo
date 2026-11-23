import { branchSchema, repoSchema, worktreeSchema } from "./schemas";
import { z } from "zod";
import { open as pickFolder } from "@tauri-apps/plugin-dialog";
import { ChevronRight, Folder } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { worktreeNameField } from "./addons";
import { rpcParsed } from "./api";
import { openWorktree } from "./actions";
import { Button, Collapsible, CollapsiblePanel, CollapsibleTrigger, Combobox, ConfirmDialog, Dialog, DialogActions, DialogContent, DialogTitle, IconButton, Segmented } from "./components/ui";
import { AgentHooks } from "./Settings";
import { DiagnosticsDialog } from "./shell/Diagnostics";
import type { DiagTab } from "./shell/diagnosticsModel";
import { ImportSession } from "./NewSpace";
import { SpaceIconPicker } from "./SpaceIconPicker";
import { machineOf } from "./spaces";
import { setState, showStatus, useStore, type Dialog as DialogSpec } from "./store";
import type { Branch, WorktreePrefill } from "./types";
import { branchPlan, cloneDest, createMetadata, defaultRepoId, repoError, repoInputValid, type RepoSource } from "./createWorktree";

const DIAG_TAB: Partial<Record<DialogSpec["kind"], DiagTab>> = { diagnostics: "all", "config-check": "config", "hook-log": "hooks" };

const WIDTH: Partial<Record<DialogSpec["kind"], number>> = { diagnostics: 640, "config-check": 640, "hook-log": 640, "import-session": 560, "space-icon": 456 };

/** Store-driven dialogs. The shell (portal, focus trap, Escape, focus return) comes from the Dialog primitive. */
export function Dialogs() {
  const dialog = useStore((s) => s.dialog);
  const last = useRef<DialogSpec | null>(null);
  if (dialog) last.current = dialog;
  const shown = dialog ?? last.current;
  if (!shown) return null;
  const close = () => setState({ dialog: null });
  const onOpenChange = (open: boolean) => !open && close();
  if (shown.kind === "confirm") {
    return <ConfirmDialog key={shown.title} open={!!dialog} onOpenChange={onOpenChange} title={shown.title} description={shown.body} confirmLabel={shown.confirmLabel} destructive={shown.destructive} check={shown.check} onConfirm={shown.onConfirm} />;
  }
  const diagTab = DIAG_TAB[shown.kind];
  return (
    <Dialog open={!!dialog} onOpenChange={onOpenChange}>
      <DialogContent width={WIDTH[shown.kind]} className={`dialog-${shown.kind}`}>
        {shown.kind === "add-repo" && <AddRepo close={close} />}
        {shown.kind === "create-worktree" && <CreateWorktree close={close} prefill={shown} />}
        {shown.kind === "import-session" && <ImportSession close={close} machine={shown.machine ?? null} />}
        {shown.kind === "prompt" && <Prompt close={close} title={shown.title} initial={shown.initial} placeholder={shown.placeholder} onSubmit={shown.onSubmit} />}
        {shown.kind === "integrations" && <IntegrationsDialog close={close} />}
        {shown.kind === "space-icon" && <SpaceIconPicker worktreeId={shown.worktreeId} close={close} />}
        {diagTab && <DiagnosticsDialog key={shown.kind} tab={diagTab} />}
      </DialogContent>
    </Dialog>
  );
}

function Prompt({ close, title, initial, placeholder, onSubmit }: { close: () => void; title: string; initial: string; placeholder?: string; onSubmit: (v: string) => void }) {
  const [value, setValue] = useState(initial);
  const submit = () => {
    close();
    onSubmit(value);
  };
  return (
    <>
      <DialogTitle>{title}</DialogTitle>
      <input value={value} placeholder={placeholder} onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => e.key === "Enter" && submit()} />
      <DialogActions>
        <Button variant="ghost" onClick={close}>
          Cancel
        </Button>
        <Button variant="default" onClick={submit}>
          Save
        </Button>
      </DialogActions>
    </>
  );
}

const SOURCES = [
  { value: "folder" as RepoSource, label: "Folder on this Mac" },
  { value: "url" as RepoSource, label: "Clone a URL" },
];

/** Two ways in, one field each. The error says what is wrong and what to do; Add stays off until the text can work. */
function AddRepo({ close }: { close: () => void }) {
  const repos = useStore((s) => s.repos);
  const [source, setSource] = useState<RepoSource>("folder");
  const [text, setText] = useState({ folder: "", url: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const value = text[source];
  const valid = repoInputValid(source, value);
  const dest = source === "url" && valid ? cloneDest(value, repos) : null;
  const edit = (next: string) => {
    setText({ ...text, [source]: next });
    setError(null);
  };
  const pick = (next: RepoSource) => {
    setSource(next);
    setError(null);
  };
  const add = async () => {
    if (!valid || busy) return;
    setBusy(true);
    setError(null);
    try {
      const repo = source === "folder" ? await rpcParsed("repo_add", repoSchema, { path: value.trim() }) : await rpcParsed("repo_clone", repoSchema, { url: value.trim(), dest });
      close();
      showStatus(`Added ${repo.name}`);
    } catch (e) {
      setError(repoError(source, (e as Error).message));
    } finally {
      setBusy(false);
    }
  };
  const browse = async () => {
    const picked = await pickFolder({ directory: true, multiple: false }).catch(() => null);
    if (typeof picked === "string") edit(picked);
  };
  return (
    <>
      <DialogTitle>Add a repository</DialogTitle>
      <Segmented label="Add from" role="tablist" options={SOURCES} value={source} onPick={pick} className="choice-row" />
      <div className="field-with-icon" data-error={error ? "" : undefined}>
        <input
          key={source}
          autoFocus
          className="mono"
          aria-label={source === "folder" ? "Repository folder" : "Repository URL"}
          aria-invalid={!!error}
          aria-describedby="add-repo-note"
          value={value}
          placeholder={source === "folder" ? "~/code/notes" : "git@github.com:acme/notes.git"}
          onChange={(e) => edit(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && void add()}
        />
        {source === "folder" && (
          <IconButton label="Choose a folder" onClick={browse}>
            <Folder className="icon" />
          </IconButton>
        )}
      </div>
      <p id="add-repo-note" className={error ? "field-error" : "field-note"}>
        {error ?? (dest ? `Clones into ${dest}.` : source === "folder" ? "The folder that holds .git." : "An https or ssh address.")}
      </p>
      <DialogActions>
        <Button variant="ghost" onClick={close}>
          Cancel
        </Button>
        <Button variant="default" disabled={!valid || busy} onClick={() => void add()}>
          {busy ? (source === "url" ? "Cloning" : "Adding") : "Add"}
        </Button>
      </DialogActions>
    </>
  );
}

/** New worktree…: a repository picker in the title row, a branch box that says what Create does, the rest folded. */
export function CreateWorktree({ close, prefill, machine }: { close: () => void; prefill: WorktreePrefill; machine?: string | null }) {
  const allRepos = useStore((s) => s.repos);
  const repos = useMemo(() => (machine === undefined ? allRepos : allRepos.filter((r) => machineOf(r.id) === machine)), [allRepos, machine]);
  const fallbackRepo = useStore((s) => defaultRepoId(repos, s.worktrees, s.ui.activeWorktreeId));
  const [repo, setRepo] = useState(prefill.repoId ?? fallbackRepo);
  const [tags, setTags] = useState((prefill.tags ?? []).join(", "));
  const [more, setMore] = useState((prefill.tags ?? []).length > 0);
  const [branch, setBranch] = useState("");
  const [from, setFrom] = useState("");
  const [path, setPath] = useState("");
  const [busy, setBusy] = useState(false);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [error, setError] = useState<string | null>(null);
  const highlighted = useRef<string | undefined>(undefined);
  const creating = useRef(false);
  const named = worktreeNameField() !== null;
  useEffect(() => {
    if (!repo && repos[0]) setRepo(repos[0].id);
  }, [repos, repo]);
  useEffect(() => {
    setBranches([]);
    if (repo) rpcParsed("branch_list", z.array(branchSchema), { repo_id: repo }).then(setBranches).catch(() => setBranches([]));
  }, [repo]);
  const r = repos.find((x) => x.id === repo);
  const base = branches.some((b) => b.name === "main") ? "main" : (branches.find((b) => b.upstream)?.name ?? "main");
  const plan = branchPlan(branch, branches);
  const defaultPath = r?.worktree_parent ? `${r.worktree_parent}/<name>` : "";
  const create = async (name = branch) => {
    const wanted = name.trim();
    if (!repo || creating.current) return;
    const p = branchPlan(wanted, branches);
    creating.current = true;
    setBusy(true);
    setError(null);
    try {
      const w = await rpcParsed("worktree_create", worktreeSchema, {
        repo_id: repo,
        branch: wanted,
        new_branch: p.newBranch,
        start_ref: p.tracks ?? (p.newBranch && from.trim() ? from.trim() : null),
        path: path.trim() || null,
        name_hint: null,
        metadata: createMetadata(tags),
      });
      close();
      openWorktree(w.id);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      creating.current = false;
      setBusy(false);
    }
  };
  const onBranchKey = (e: { key: string; preventDefault: () => void }) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    const name = highlighted.current ?? branch;
    setBranch(name);
    void create(name);
  };
  return (
    <>
      <div className="dialog-title-row">
        <DialogTitle>New worktree in</DialogTitle>
        <select aria-label="Repository" className="title-picker" value={repo} onChange={(e) => setRepo(e.target.value)}>
          {repos.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </select>
      </div>
      <span className="field-label">Branch</span>
      <div className="field-with-chip">
        <Combobox
          aria-label="Branch"
          className="mono"
          value={branch}
          items={branches.map((b) => b.name)}
          detail={(name) => branchPlan(name, branches).chip}
          placeholder={`${r?.branch_prefix ?? ""}branch-name`}
          empty="No branch matches"
          onValueChange={setBranch}
          onSelect={setBranch}
          onHighlight={(name) => (highlighted.current = name)}
          onKeyDown={onBranchKey}
        />
        <span className="field-chip" data-chip={plan.newBranch && !plan.tracks ? "new" : "tracks"}>
          {plan.chip}
        </span>
      </div>
      {plan.newBranch && !plan.tracks && (
        <div className="branch-from">
          <span>from</span>
          <input className="mono from-ref" aria-label="Start from" value={from} placeholder={base} size={Math.max(4, (from || base).length)} onChange={(e) => setFrom(e.target.value)} />
        </div>
      )}
      <Collapsible open={more} onOpenChange={setMore} className="fold">
        <CollapsibleTrigger className="fold-trigger">
          <ChevronRight className="icon fold-chevron" aria-hidden />
          Location and tags
        </CollapsibleTrigger>
        <CollapsiblePanel className="fold-panel">
          <label htmlFor="new-worktree-path">Location</label>
          <input id="new-worktree-path" className="mono" value={path} placeholder={defaultPath} onChange={(e) => setPath(e.target.value)} />
          <label htmlFor="new-worktree-tags">Tags (comma-separated)</label>
          <input id="new-worktree-tags" value={tags} placeholder="none" onChange={(e) => setTags(e.target.value)} />
        </CollapsiblePanel>
      </Collapsible>
      {error && <p className="field-error">{error}</p>}
      <DialogActions>
        <Button variant="ghost" onClick={close}>
          Cancel
        </Button>
        <Button variant="default" disabled={busy || !repo || (!named && !branch.trim() && !path.trim())} onClick={() => void create()}>
          {busy ? "Creating" : "Create"}
        </Button>
      </DialogActions>
    </>
  );
}

function IntegrationsDialog({ close }: { close: () => void }) {
  return (
    <>
      <DialogTitle>Agent hooks</DialogTitle>
      <div className="dialog-hooks">
        <AgentHooks />
      </div>
      <DialogActions>
        <Button variant="ghost" onClick={close}>
          Close
        </Button>
      </DialogActions>
    </>
  );
}
