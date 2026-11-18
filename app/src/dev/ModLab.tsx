import { useEffect, useState } from "react";
import { loadMeta } from "../mods/runtime";
import { ModStatusItems, pageOf, sectionOf } from "../mods/slots";
import { getState, setState } from "../store";
import type { AgentPresence, AgentState, ModFile, Worktree } from "../types";

const sources = import.meta.glob<string>("../../../crates/tomod/mods/*.js", { query: "?raw", import: "default", eager: true });

const examples: ModFile[] = Object.entries(sources).map(([path, source]) => {
  const name = path.split("/").pop()!.replace(/\.js$/, "");
  const header = (key: string) => source.match(new RegExp(`^// ${key}: (.*)$`, "m"))?.[1] ?? "";
  return { name, label: header("label"), about: header("about"), source, builtin: true };
});

const git = (files: number, added: number, removed: number, ahead: number | null, behind: number | null) => ({
  branch: "x",
  head: "abc1234",
  detached: false,
  dirty: files > 0,
  files_changed: files,
  untracked: 0,
  conflicts: 0,
  insertions: added,
  deletions: removed,
  ahead,
  behind,
  upstream: ahead === null ? null : "origin/x",
});

const wt = (id: string, branch: string, g: ReturnType<typeof git>): Worktree =>
  ({ id, repo_id: "r1", path: `/src/${id}`, name: id, branch, head: "abc1234", detached: false, is_main: false, exists: true, git: g, metadata: { display_name: null, tags: [] }, last_active_ms: 0, first_seen_ms: 0, archived_at_ms: null, archiving: false, tab_count: 1, pane_count: 1 }) as Worktree;

const agent = (worktreeId: string, state: AgentState, activity: string | null, n = 0): AgentPresence =>
  ({ pane_id: `${worktreeId}-${n}`, worktree_id: worktreeId, kind: "claude", state, session_ref: null, authority: "lifecycle", updated_at_ms: 0, pid: null, estimated: false, seen: false, activity }) as AgentPresence;

/** Every example mod in its slot, on fixture state: `#mod-lab`. */
export function ModLab() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const worktrees = [wt("retry-queue", "ENG-12-retry-queue", git(3, 120, 14, 2, 0)), wt("migrations", "ENG-14-migrations", git(9, 840, 310, 0, 3)), wt("web", "main", git(0, 0, 0, 0, 0))];
    const agents = [agent("retry-queue", "working", "Writing the retry loop"), agent("migrations", "waiting", "Apply these changes?"), agent("web", "done", null), agent("web", "idle", null, 1)];
    setState({
      loaded: true,
      repos: [{ id: "r1", path: "/src/acme", name: "acme", exists: true, remote_url: null }] as never,
      worktrees,
      agents: Object.fromEntries(agents.map((a) => [a.pane_id, a])),
      endpoints: { "retry-queue": [{ id: "e", worktree_id: "retry-queue", pane_id: null, action_id: null, pid: 1, process: "node", protocol: "Http", status: 200, probing: false, host: "127.0.0.1", port: 3000, label: "vite", discovered_at_ms: 0, source: null }] },
      ui: { ...getState().ui, view: "worktree", activeWorktreeId: "retry-queue", modsOn: Object.fromEntries(examples.map((m) => [m.name, true])) },
      mods: examples,
    } as never);
    void Promise.all(examples.map(async (m) => [m.name, await loadMeta(m.name, m.source)] as const)).then((metas) => {
      setState({ modMeta: Object.fromEntries(metas) });
      setReady(true);
    });
  }, []);
  if (!ready) return null;
  const metas = getState().modMeta;
  const named = (slot: string) => examples.filter((m) => {
    const meta = metas[m.name];
    return meta?.ok && meta.value.slot === slot;
  });
  const worktree = getState().worktrees[0];
  return (
    <div className="mod-lab" style={{ display: "grid", gap: 24, padding: 24, background: "var(--bg)", color: "var(--fg)", minHeight: "100vh" }}>
      <footer className="bottom-strip" style={{ display: "flex", height: 28 }}>
        <div className="bottom-items" style={{ display: "flex", gap: 8 }}>
          <ModStatusItems />
        </div>
      </footer>
      <div style={{ display: "grid", gridTemplateColumns: "300px 1fr", gap: 24, alignItems: "start" }}>
        <aside style={{ width: 300, background: "var(--bg-1)" }}>
          {named("inspector").map((m) => {
            const Section = sectionOf(m.name);
            return <Section key={m.name} worktree={worktree} />;
          })}
        </aside>
        <div style={{ display: "grid", gap: 24 }}>
          {named("view").map((m) => {
            const Page = pageOf(m.name);
            return (
              <div key={m.name} style={{ boxShadow: "inset 0 0 0 1px var(--line)", height: 260, overflow: "hidden" }}>
                <Page />
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
