import { builtins } from "../addons";
import { mostUrgent } from "../homeQuery";
import { agentsOf, type State } from "../store";
import type { Worktree } from "../types";

export type Tone = "muted" | "faint" | "accent" | "working" | "waiting" | "danger" | "success";
export type Click = { run: string } | { select: string } | { open: string } | { action: string };

export type ModNode =
  | { type: "text"; text: string; tone?: Tone; mono?: boolean; bold?: boolean; size?: "s" | "m" | "l"; hint?: string }
  | { type: "row" | "col"; children: ModNode[]; gap?: number; align?: "start" | "center"; grow?: boolean }
  | { type: "button"; label?: string; children: ModNode[]; click: Click | null; tone?: Tone; mono?: boolean; hint?: string }
  | { type: "mark"; state: string }
  | { type: "meter"; value: number; tone?: Tone; width?: number }
  | { type: "spacer" };

const TONES: readonly Tone[] = ["muted", "faint", "accent", "working", "waiting", "danger", "success"];
const MAX_DEPTH = 12;
const MAX_CHILDREN = 200;
const MAX_NODES = 2000;

const record = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const str = (v: unknown, max = 500): string | undefined => (typeof v === "string" ? v.slice(0, max) : typeof v === "number" ? String(v) : undefined);
const num = (v: unknown, min: number, max: number): number | undefined => (typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : undefined);
const tone = (v: unknown): Tone | undefined => (TONES.includes(v as Tone) ? (v as Tone) : undefined);
const flag = (v: unknown): boolean | undefined => (v === true ? true : undefined);

function click(o: Record<string, unknown>): Click | null {
  const run = str(o.run, 80);
  const select = str(o.select, 80);
  const open = str(o.open, 2000);
  const action = str(o.action, 80);
  if (run) return { run };
  if (select) return { select };
  if (open && /^https?:\/\//.test(open)) return { open };
  if (action) return { action };
  return null;
}

/** A safe tree from whatever a mod returned: unknown types and fields go, sizes are capped, a URL must be http. */
export function parseNode(value: unknown, depth = 0, budget = { left: MAX_NODES }): ModNode | null {
  if (budget.left-- <= 0) return null;
  const o = record(value);
  const children = (): ModNode[] =>
    depth >= MAX_DEPTH ? [] : (Array.isArray(o.children) ? o.children : []).slice(0, MAX_CHILDREN).flatMap((c) => parseNode(c, depth + 1, budget) ?? []);
  switch (o.type) {
    case "text": {
      const text = str(o.text);
      if (text === undefined) return null;
      return { type: "text", text, tone: tone(o.tone), mono: flag(o.mono), bold: flag(o.bold), size: (["s", "m", "l"] as const).find((s) => s === o.size), hint: str(o.hint, 200) };
    }
    case "row":
    case "col":
      return { type: o.type, children: children(), gap: num(o.gap, 0, 64), align: o.align === "start" || o.align === "center" ? o.align : undefined, grow: flag(o.grow) };
    case "button":
      return { type: "button", label: str(o.label, 120), children: children(), click: click(o), tone: tone(o.tone), mono: flag(o.mono), hint: str(o.hint, 200) };
    case "mark":
      return { type: "mark", state: str(o.state, 20) ?? "idle" };
    case "meter":
      return { type: "meter", value: num(o.value, 0, 1) ?? 0, tone: tone(o.tone), width: num(o.width, 8, 600) };
    case "spacer":
      return { type: "spacer" };
    default:
      return null;
  }
}

export interface ModWorktree {
  id: string;
  name: string;
  repo: string;
  branch: string | null;
  open: boolean;
  state: string | null;
  git: { files: number; added: number; removed: number; ahead: number | null; behind: number | null; conflicts: number } | null;
  /** Fields that addons add, such as `servers`. */
  [field: string]: unknown;
}

export interface ModInput {
  now: number;
  scheme: "dark" | "light";
  worktree: ModWorktree | null;
  state: {
    worktrees: ModWorktree[];
    agents: { pane: string; worktree: string; worktreeName: string; kind: string; state: string; message: string | null }[];
    attention: { id: string; worktree: string; worktreeName: string; kind: string; message: string }[];
  };
}

const name = (w: Worktree) => w.metadata.display_name ?? w.name;

function modWorktree(s: State, w: Worktree): ModWorktree {
  const g = w.git;
  return {
    id: w.id,
    name: name(w),
    repo: s.repos.find((r) => r.id === w.repo_id)?.name ?? "",
    branch: w.branch,
    open: s.ui.view === "worktree" && s.ui.activeWorktreeId === w.id,
    state: mostUrgent(agentsOf(s, w.id))?.state ?? null,
    git: g ? { files: g.files_changed + g.untracked, added: g.insertions, removed: g.deletions, ahead: g.ahead, behind: g.behind, conflicts: g.conflicts } : null,
    ...Object.assign({}, ...builtins.map((a) => a.modWorktree?.fields(s, w) ?? {})),
  };
}

/** What a mod sees. Only names, states, counts, and ports: never a path or the text of a terminal. */
export function modInput(s: State, scheme: "dark" | "light", now: number, worktreeId: string | null = null): ModInput {
  const live = s.worktrees.filter((w) => !w.archived_at_ms);
  const worktrees = live.map((w) => modWorktree(s, w));
  const nameOf = (id: string) => worktrees.find((w) => w.id === id)?.name ?? "";
  return {
    now,
    scheme,
    worktree: worktrees.find((w) => w.id === worktreeId) ?? null,
    state: {
      worktrees,
      agents: live.flatMap((w) => agentsOf(s, w.id)).map((a) => ({ pane: a.pane_id, worktree: a.worktree_id, worktreeName: nameOf(a.worktree_id), kind: a.kind, state: a.state, message: a.activity ?? null })),
      attention: s.attention.filter((a) => !a.resolved_at_ms).map((a) => ({ id: a.id, worktree: a.worktree_id, worktreeName: nameOf(a.worktree_id), kind: a.kind, message: a.message })),
    },
  };
}
