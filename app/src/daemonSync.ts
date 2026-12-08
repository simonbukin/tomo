import { z } from "zod";
import { rpcParsed } from "./api";
import { configIssueSchema } from "./schemas";
import { mergeActivity } from "./activityModel";
import { announceAttention } from "./attention";
import { attentionToastKey, configPath, configProblemToast } from "./notifyRoute";
import { openConfigFile } from "./commands/settings";
import { copyText } from "./actions";
import { addonViews, builtins, inspectorSections } from "./addons";
import { sanitizeUi } from "./uiState";
import { notedOrigins } from "./paneBarModel";
import { keepChangesOf } from "./changes";
import type { Diagnostic, ActivityEvent, AgentPresence, AttentionItem, Config, ThemeFile, Frame, Id, Machine, Pane, Repo, Snapshot, SystemStats, Tab, Worktree, WorktreeResources } from "./types";
import { dismissToastKey, failQuietly, getState, paneIds, setState, setUi, toast, DIAGNOSTICS_KEPT, type State, type ToastLevel } from "./store";

/** The pane maps, and the notes kept for each pane, for the panes that are left. */
function withPanes(s: State, panes: Record<Id, Pane>): Pick<State, "panes" | "originSeen" | "originFirstSeen"> {
  return {
    panes,
    originSeen: Object.fromEntries(Object.entries(s.originSeen).filter(([id]) => panes[id])),
    originFirstSeen: notedOrigins(s.originFirstSeen, Object.values(panes), Date.now()),
  };
}

function groupTabs(tabs: Tab[]): Record<Id, Tab[]> {
  const out: Record<Id, Tab[]> = {};
  for (const t of tabs) (out[t.worktree_id] ??= []).push(t);
  for (const list of Object.values(out)) list.sort((a, b) => a.position - b.position);
  return out;
}

export function applySnapshot(snap: Snapshot): void {
  const ui = sanitizeUi(snap.ui_state, snap.worktrees.map((w) => w.id), addonViews().map((v) => v.id), inspectorSections().map((s) => s.id));
  builtins.forEach((a) => a.onSnapshot?.(snap));
  setState((s) => ({
    ...withPanes(s, Object.fromEntries(snap.panes.map((p) => [p.id, p]))),
    loaded: true,
    config: snap.config,
    repos: snap.repos,
    worktrees: snap.worktrees,
    tabs: groupTabs(snap.tabs),
    agents: Object.fromEntries(snap.agents.map((a) => [a.pane_id, a])),
    attention: snap.attention,
    resources: Object.fromEntries(snap.resources.map((r) => [r.worktree_id, r])),
    machines: snap.machines ?? [],
    daemonStatus: snap.status,
    naming: {},
    ui,
  }));
  checkHealthOnce();
}

function checkHealthOnce(): void {
  if (getState().healthChecked) return;
  setState({ healthChecked: true });
  rpcParsed("config_check", z.array(configIssueSchema))
    .then((issues) => {
      const errors = issues.filter((i) => i.level === "error");
      const problem = configProblemToast(errors, configPath(getState().daemonStatus?.data_dir), { open: openConfigFile, copy: (prompt) => copyText(prompt, "Prompt") });
      if (problem) toast(problem);
    })
    .catch(failQuietly("config_check"));
}

export function applyFrame(frame: Frame): void {
  builtins.forEach((a) => a.onFrame?.(frame));
  const d = frame.data as never;
  switch (frame.event) {
    case "repos_changed":
      setState({ repos: (d as { repos: Repo[] }).repos });
      break;
    case "worktrees_changed":
      setState((s) => {
        const worktrees = (d as { worktrees: Worktree[] }).worktrees;
        return { worktrees, ...keepChangesOf(s, worktrees) };
      });
      break;
    case "machines_changed":
      setState({ machines: (d as { machines: Machine[] }).machines });
      break;
    case "worktree_archiving": {
      const { worktree_id } = d as { worktree_id: Id };
      setState((s) => ({ worktrees: s.worktrees.map((w) => (w.id === worktree_id ? { ...w, archiving: true } : w)) }));
      break;
    }
    case "worktree_naming": {
      const { worktree_id, naming } = d as { worktree_id: Id; naming: boolean };
      setState((s) => ({ naming: naming ? { ...s.naming, [worktree_id]: true } : Object.fromEntries(Object.entries(s.naming).filter(([id]) => id !== worktree_id)) }));
      break;
    }
    case "config_changed":
      setState({ config: (d as { config: Config }).config });
      break;
    case "themes_changed":
      setState({ themes: (d as { themes: ThemeFile[] }).themes });
      break;
    case "hook_ran":
      break;
    case "metadata_changed": {
      const { worktree_id, metadata } = d as { worktree_id: Id; metadata: Worktree["metadata"] };
      setState((s) => ({ worktrees: s.worktrees.map((w) => (w.id === worktree_id ? { ...w, metadata } : w)) }));
      break;
    }
    case "tabs_changed": {
      const { worktree_id, tabs } = d as { worktree_id: Id; tabs: Tab[] };
      setState((s) => {
        const next = { ...s.tabs };
        if (tabs.length) next[worktree_id] = tabs;
        else delete next[worktree_id];
        const live = new Set(Object.values(next).flat().flatMap((t) => paneIds(t.layout)));
        const panes = Object.fromEntries(Object.entries(s.panes).filter(([id, p]) => p.worktree_id !== worktree_id || live.has(id)));
        const agents = Object.fromEntries(Object.entries(s.agents).filter(([id]) => panes[id]));
        return { ...withPanes(s, panes), tabs: next, agents };
      });
      break;
    }
    case "pane_changed": {
      const { pane } = d as { pane: Pane };
      setState((s) => withPanes(s, { ...s.panes, [pane.id]: pane }));
      break;
    }
    case "pane_exited": {
      const { pane_id, exit_code } = d as { pane_id: Id; exit_code: number | null };
      setState((s) => (s.panes[pane_id] ? { panes: { ...s.panes, [pane_id]: { ...s.panes[pane_id], live: false, exit_code } } } : {}));
      break;
    }
    case "agent_changed": {
      const { agent } = d as { agent: AgentPresence };
      setState((s) => ({
        agents: { ...s.agents, [agent.pane_id]: agent },
        panes: s.panes[agent.pane_id] ? { ...s.panes, [agent.pane_id]: { ...s.panes[agent.pane_id], agent } } : s.panes,
      }));
      break;
    }
    case "agent_removed": {
      const { pane_id } = d as { pane_id: Id };
      setState((s) => {
        const agents = { ...s.agents };
        delete agents[pane_id];
        return { agents };
      });
      break;
    }
    case "attention_added": {
      const { item } = d as { item: AttentionItem };
      setState((s) => ({ attention: [...s.attention.filter((a) => a.id !== item.id), item] }));
      void announceAttention(item);
      break;
    }
    case "attention_resolved": {
      const { id } = d as { id: Id };
      setState((s) => ({ attention: s.attention.filter((a) => a.id !== id) }));
      dismissToastKey(attentionToastKey(id));
      break;
    }
    case "activity_added":
      setState((s) => ({ activity: mergeActivity(s.activity, [(d as { event: ActivityEvent }).event]) }));
      break;
    case "attention_viewed": {
      const { id } = d as { id: Id };
      setState((s) => ({ attention: s.attention.map((a) => (a.id === id ? { ...a, viewed_at_ms: Date.now() } : a)) }));
      break;
    }
    case "attention_cleared":
      setState((s) => ({ attention: [], toasts: s.toasts.filter((t) => !t.key?.startsWith(attentionToastKey(""))) }));
      break;
    case "resources":
      setState({ resources: Object.fromEntries((d as { worktrees: WorktreeResources[] }).worktrees.map((r) => [r.worktree_id, r])) });
      break;
    case "focus_request": {
      const req = d as { worktree_id: Id; tab_id: Id; pane_id: Id };
      setState((s) => ({
        focusRequest: { ...req, nonce: (s.focusRequest?.nonce ?? 0) + 1 },
        attention: s.attention.map((a) => (a.pane_id === req.pane_id && !a.viewed_at_ms ? { ...a, viewed_at_ms: Date.now() } : a)),
      }));
      setUi({ view: "worktree", activeWorktreeId: req.worktree_id });
      break;
    }
    case "notice": {
      const n = d as { level: ToastLevel; message: string };
      toast({ level: n.level, title: n.message });
      break;
    }
    case "diagnostic": {
      const { diagnostic } = d as { diagnostic: Diagnostic };
      setState((s) => ({ diagnostics: [...s.diagnostics, diagnostic].slice(-DIAGNOSTICS_KEPT) }));
      break;
    }
    case "system_stats":
      setState({ system: (d as { stats: SystemStats }).stats });
      break;
  }
}
