import { describe, expect, it } from "vitest";
import type { ProcessInfo } from "./types";
import { processName, processRows } from "./processRows";

const proc = (pid: number, ppid: number | null, name: string, cmd: string, depth: number, cpu = 0): ProcessInfo => ({ pid, ppid, name, cmd, cwd: null, cpu_percent: cpu, rss_bytes: 0, start_time_s: 0, worktree_id: "w", pane_id: "p", ownership: "owned", depth });

describe("processName", () => {
  it("names a runner by its script and a node script by its file", () => {
    expect(processName({ name: "node", cmd: "node /usr/local/bin/pnpm dev" })).toBe("pnpm dev");
    expect(processName({ name: "node", cmd: "node /w/node_modules/.bin/vitest run" })).toBe("vitest");
    expect(processName({ name: "cargo", cmd: "cargo test -p tomod" })).toBe("cargo test");
    expect(processName({ name: "zsh", cmd: "-zsh" })).toBe("zsh");
  });
});

describe("processRows", () => {
  it("lists parents before children and says where a child came from, past any shell", () => {
    const rows = processRows([
      proc(79002, null, "zsh", "-zsh", 0),
      proc(81203, null, "claude", "claude", 0, 3),
      proc(81300, 81203, "sh", "sh -c vitest", 1),
      proc(81377, 81300, "node", "node /w/node_modules/.bin/vitest", 2, 41),
      proc(79910, null, "node", "node /bin/pnpm dev", 0),
      proc(79925, 79910, "node", "node /w/node_modules/.bin/vite", 1, 2),
    ]);
    expect(rows.map((r) => [r.name, r.from, r.cpu, r.pid])).toEqual([
      ["zsh", null, "0%", 79002],
      ["pnpm dev", null, "0%", 79910],
      ["vite", "pnpm dev", "2%", 79925],
      ["claude", null, "3%", 81203],
      ["sh", "claude", "0%", 81300],
      ["vitest", "claude", "41%", 81377],
    ]);
    expect(rows.find((r) => r.pid === 81203)?.killable).toBe(false);
    expect(rows.find((r) => r.pid === 81377)?.killable).toBe(true);
  });

  it("survives a process that names itself as its parent", () => {
    expect(processRows([proc(1, 1, "x", "x", 0)]).map((r) => r.from)).toEqual([null]);
  });
});
