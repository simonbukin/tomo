import { describe, expect, it } from "vitest";
import { archiveBody, branchPlan, cloneDest, repoError, repoInputValid, repoNameOf } from "./createWorktree";
import type { Branch, Repo } from "./types";

const branch = (name: string, remote: string | null, upstream: string | null = null): Branch => ({ name, remote, upstream, committed_at_ms: 0 });
const branches = [branch("main", null, "origin/main"), branch("fix/pane-resume-offset", null, "origin/fix/pane-resume-offset"), branch("scratch", null), branch("feat/ports", "origin")];

describe("the branch box", () => {
  it("is new for a name no branch has, and for an empty box", () => {
    expect(branchPlan("you/flat-sidebar", branches)).toEqual({ chip: "new", newBranch: true, tracks: null });
    expect(branchPlan("", branches)).toEqual({ chip: "new", newBranch: true, tracks: null });
  });

  it("tracks origin for a branch that exists there, and checks out a local one", () => {
    expect(branchPlan(" fix/pane-resume-offset ", branches)).toEqual({ chip: "tracks origin", newBranch: false, tracks: null });
    expect(branchPlan("feat/ports", branches)).toEqual({ chip: "tracks origin", newBranch: true, tracks: "origin/feat/ports" });
    expect(branchPlan("scratch", branches)).toEqual({ chip: "local", newBranch: false, tracks: null });
  });
});

describe("add a repository", () => {
  it("takes a full or home path, or a git URL with a name", () => {
    expect(repoInputValid("folder", "~/code/notes")).toBe(true);
    expect(repoInputValid("folder", "/srv/notes")).toBe(true);
    expect(repoInputValid("folder", "notes")).toBe(false);
    expect(repoInputValid("folder", "  ")).toBe(false);
    expect(repoInputValid("url", "git@github.com:acme/notes.git")).toBe(true);
    expect(repoInputValid("url", "https://github.com/acme/notes")).toBe(true);
    expect(repoInputValid("url", "github.com/acme/notes")).toBe(false);
  });

  it("clones next to the repositories Tomo has on this Mac, else into ~/code", () => {
    expect(repoNameOf("https://github.com/acme/notes.git/")).toBe("notes");
    const repos = [{ id: "r1", path: "/Users/you/code/tomo" }, { id: "r2", path: "/Users/you/code/web" }, { id: "r3", path: "/srv/one" }] as Repo[];
    expect(cloneDest("git@github.com:acme/notes.git", repos)).toBe("/Users/you/code/notes");
    expect(cloneDest("git@github.com:acme/notes.git", [])).toBe("~/code/notes");
    const remote = [{ id: "studio/r4", path: "/home/you/src/a" }, { id: "studio/r5", path: "/home/you/src/b" }] as Repo[];
    expect(cloneDest("git@github.com:acme/notes.git", [...repos, ...remote])).toBe("/Users/you/code/notes");
    expect(cloneDest("git@github.com:acme/notes.git", remote)).toBe("~/code/notes");
  });

  it("says what is wrong and what to do", () => {
    expect(repoError("folder", "fatal: not a git repository (or any of the parent directories): .git")).toBe("Not a git repository. Pick the folder that holds .git.");
    expect(repoError("url", "fatal: destination path 'notes' already exists and is not an empty directory.")).toContain("already there");
    expect(repoError("url", "ssh: Could not resolve hostname github.cmo")).toContain("could not reach");
  });
});

describe("the archive confirm", () => {
  it("says the folder goes and the branch stays, with the commits not pushed", () => {
    const git = (ahead: number, dirty = false) => ({ ahead, dirty }) as never;
    expect(archiveBody({ branch: "fix/pane-resume-offset", git: git(2) })).toBe("The worktree folder is removed. The branch `fix/pane-resume-offset` stays, with 2 commits not pushed.");
    expect(archiveBody({ branch: "a", git: git(0, true) })).toBe("The worktree folder is removed. The branch `a` stays. Uncommitted changes go into a checkpoint commit first.");
    expect(archiveBody({ branch: null, git: null })).toBe("The worktree folder is removed. The commits stay.");
  });
});
