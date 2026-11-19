import type { ProcessInfo } from "./types";

/** One flat row of the Processes section. `from` names where a child came from, such as `claude`. */
export interface ProcessRow {
  pid: number;
  name: string;
  cmd: string;
  from: string | null;
  cpu: string;
  killable: boolean;
}

const SHELLS = new Set(["zsh", "bash", "fish", "sh", "dash", "nu", "login"]);
const RUNNERS = new Set(["pnpm", "npm", "yarn", "bun", "cargo", "make", "just", "npx", "uv", "go", "deno"]);
const INTERPRETERS = new Set(["node", "python", "python3", "ruby", "deno", "bun"]);

const basename = (word: string): string => word.split("/").pop() ?? word;

/** The name a person knows a process by: `pnpm dev`, `vitest` for a node script, else its own name. */
export function processName(p: Pick<ProcessInfo, "name" | "cmd">): string {
  const [first = "", ...rest] = p.cmd.trim().split(/\s+/);
  const program = basename(first).replace(/^-/, "") || p.name;
  const args = rest.filter((w) => !w.startsWith("-"));
  if (INTERPRETERS.has(program) && args[0]) {
    const script = basename(args[0]).replace(/\.(m?js|cjs|ts|py|rb)$/, "");
    return RUNNERS.has(script) && args[1] ? `${script} ${args[1]}` : script;
  }
  return RUNNERS.has(program) && args[0] ? `${program} ${args[0]}` : p.name || program;
}

const isShell = (name: string): boolean => SHELLS.has(name);

/**
 * The processes of a worktree as one flat list in tree order: each parent before its children, by pid. A child says
 * the nearest ancestor that is not a shell ("from claude") instead of stepping in. At most `limit` rows.
 */
export function processRows(list: readonly ProcessInfo[], limit = 25): ProcessRow[] {
  const byPid = new Map(list.map((p) => [p.pid, p]));
  const children = (pid: number | null) => list.filter((p) => (pid === null ? p.ppid === null || p.ppid === p.pid || !byPid.has(p.ppid) : p.ppid === pid && p.pid !== pid)).sort((a, b) => a.pid - b.pid);
  const ancestorName = (p: ProcessInfo, hops = 0): string | null => {
    const parent = p.ppid === null || p.ppid === p.pid ? undefined : byPid.get(p.ppid);
    if (!parent || hops > 32) return null;
    const name = processName(parent);
    return isShell(name) ? ancestorName(parent, hops + 1) : name;
  };
  const walk = (p: ProcessInfo, seen: ReadonlySet<number>): ProcessInfo[] => (seen.has(p.pid) ? [] : [p, ...children(p.pid).flatMap((c) => walk(c, new Set([...seen, p.pid])))]);
  return children(null)
    .flatMap((root) => walk(root, new Set()))
    .slice(0, limit)
    .map((p) => ({
      pid: p.pid,
      name: processName(p),
      cmd: p.cmd,
      from: ancestorName(p),
      cpu: `${p.cpu_percent.toFixed(0)}%`,
      killable: p.ownership === "owned" && p.depth > 0,
    }));
}
