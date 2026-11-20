import { describe, expect, it } from "vitest";
import { branchName, cycleStartWith, startGroups, type StartInput } from "./startModel";
import type { Branch, Repo, Worktree } from "./types";

const repo = (id: string, name: string) => ({ id, name, path: `/src/${name}`, exists: true, remote_url: null }) as unknown as Repo;
const space = (id: string, name: string, repoId: string, branch: string | null, last: number, patch: Partial<Worktree> = {}) =>
  ({ id, name, repo_id: repoId, kind: repoId ? "worktree" : "loose", path: `/Users/you/${name}`, branch, exists: true, archived_at_ms: null, last_active_ms: last, tab_count: 0, ...patch }) as unknown as Worktree;
const branch = (name: string, remote: string | null = null) => ({ name, remote, upstream: null, committed_at_ms: 0 }) as unknown as Branch;

const repos = [repo("tomo", "tomo"), repo("notes", "notes")];
const worktrees = [
  space("kume", "Kumejima", "tomo", "you/tab-trail", 30),
  space("hachi", "Hachijō", "notes", "you/release-notes", 20),
  space("izu", "izu", "", null, 10),
  space("old", "Old", "tomo", "you/gone", 40, { archived_at_ms: 5 }),
];
const input = (patch: Partial<StartInput> = {}): StartInput => ({ worktrees, repos, query: "", mode: { kind: "list" }, branches: [], prefix: "you/", ...patch });
const labels = (s: StartInput) => startGroups(s).map((g) => [g.label, g.rows.map((r) => r.label)]);

describe("start in", () => {
  it("lists recent places newest first, a new branch per repo by use, and a plain terminal", () => {
    expect(labels(input())).toEqual([
      ["Recent", ["Kumejima", "Hachijō", "izu"]],
      ["New branch", ["New branch in tomo", "New branch in notes"]],
      ["Other", ["Just a terminal"]],
    ]);
  });

  it("filters places by name, branch or repo", () => {
    expect(labels(input({ query: "kume" }))).toEqual([["Recent", ["Kumejima"]]]);
    expect(labels(input({ query: "notes" }))).toEqual([
      ["Recent", ["Hachijō"]],
      ["New branch", ["New branch in notes"]],
    ]);
  });

  it("offers the typed word as a new branch when no place matches", () => {
    expect(labels(input({ query: "rail-polish" }))).toEqual([["New branch", ["New branch you/rail-polish", "New branch you/rail-polish"]]]);
    const row = startGroups(input({ query: "rail-polish" }))[0].rows[0];
    expect(row).toMatchObject({ kind: "create", repoId: "tomo", branch: "you/rail-polish" });
  });

  it("in branch mode, creates the typed branch or opens one that exists", () => {
    const branches = [branch("main"), branch("feat/linux-units"), branch("you/rail", "origin")];
    expect(labels(input({ mode: { kind: "branch", repoId: "tomo" }, branches }))).toEqual([["Or open a branch you have", ["main", "feat/linux-units", "you/rail"]]]);
    expect(labels(input({ mode: { kind: "branch", repoId: "tomo" }, branches, query: "linux" }))).toEqual([
      ["New branch", ["Create you/linux"]],
      ["Or open a branch you have", ["feat/linux-units"]],
    ]);
    expect(labels(input({ mode: { kind: "branch", repoId: "tomo" }, branches, query: "feat/linux-units" }))).toEqual([["Or open a branch you have", ["feat/linux-units"]]]);
  });

  it("keeps a slash name as typed and cycles Start with both ways", () => {
    expect(branchName("fix/x", "you/")).toBe("fix/x");
    expect(branchName("x", "you/")).toBe("you/x");
    expect(cycleStartWith("terminal")).toBe("claude");
    expect(cycleStartWith("terminal", true)).toBe("pi");
  });
});
