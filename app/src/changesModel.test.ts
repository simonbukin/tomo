import { describe, expect, it } from "vitest";
import type { ChangedFile } from "./generated";
import { changesFailure, changesText, remoteOf, seenText, splitPath, takesNote, totals, type NoteFacts } from "./changesModel";
import { sectionOpen, toggledSections } from "./sectionState";

const file = (path: string, insertions: number, deletions: number): ChangedFile => ({ path, change: "modified", insertions, deletions });

describe("changed files", () => {
  it("splits a path into the name and its folder", () => {
    expect(splitPath("app/src/Sidebar.tsx")).toEqual({ name: "Sidebar.tsx", folder: "app/src" });
    expect(splitPath("notes.md")).toEqual({ name: "notes.md", folder: "" });
  });

  it("adds up the line counts and says how far a review got", () => {
    const files = [file("a.ts", 12, 10), file("b.ts", 41, 18), file("c.ts", 30, 6), file("d.ts", 5, 6)];
    expect(totals(files)).toEqual({ insertions: 88, deletions: 40 });
    expect(seenText(files, [])).toBe("4 files");
    expect(seenText(files, ["a.ts", "gone.ts"])).toBe("4 files, 1 seen");
    expect(seenText([files[0]], [])).toBe("1 file");
  });

  it("says the changes of the Git section and the remote of an upstream", () => {
    expect(changesText(6, 1)).toBe("6 files, 1 untracked");
    expect(changesText(1, 0)).toBe("1 file");
    expect(changesText(0, 2)).toBe("2 untracked");
    expect(changesText(0, 0)).toBe("clean");
    expect(remoteOf("origin/you/branch")).toBe("origin");
  });
});

describe("open sections", () => {
  it("follows the saved closed list, and during a review only Review and what the person opened for it", () => {
    expect(sectionOpen("git", ["processes"], null)).toBe(true);
    expect(sectionOpen("processes", ["processes"], null)).toBe(false);
    expect(sectionOpen("review", [], { opened: [] })).toBe(true);
    expect(sectionOpen("git", [], { opened: [] })).toBe(false);
    expect(sectionOpen("git", [], { opened: ["git"] })).toBe(true);
  });

  it("adds a closed section once and removes an opened one", () => {
    expect(toggledSections(["sessions"], "git", false)).toEqual(["sessions", "git"]);
    expect(toggledSections(["sessions", "git"], "git", false)).toEqual(["sessions", "git"]);
    expect(toggledSections(["sessions", "git"], "sessions", true)).toEqual(["git"]);
  });
});

describe("a note to the reviewing agent", () => {
  const ready: NoteFacts = { pane: { live: true, origin: "live" }, agent: { state: "waiting", sleep: undefined }, daemonUp: true, machine: null };
  it("goes to an agent that runs, awake, over lines that are up", () => {
    expect(takesNote(ready)).toBe(true);
    expect(takesNote({ ...ready, pane: { live: true, origin: "resumed" }, machine: "connected" })).toBe(true);
  });
  it("never goes to a shell that took the agent's place, a sleeping agent, or over a line that is down", () => {
    expect(takesNote({ ...ready, pane: null })).toBe(false);
    expect(takesNote({ ...ready, pane: { live: false, origin: "live" } })).toBe(false);
    expect(takesNote({ ...ready, pane: { live: true, origin: "restored" } })).toBe(false);
    expect(takesNote({ ...ready, agent: null })).toBe(false);
    expect(takesNote({ ...ready, agent: { state: "exited", sleep: undefined } })).toBe(false);
    expect(takesNote({ ...ready, agent: { state: "dead", sleep: undefined } })).toBe(false);
    expect(takesNote({ ...ready, agent: { state: "idle", sleep: "asleep" } })).toBe(false);
    expect(takesNote({ ...ready, agent: { state: "idle", sleep: "waking" } })).toBe(false);
    expect(takesNote({ ...ready, daemonUp: false })).toBe(false);
    expect(takesNote({ ...ready, machine: "unreachable" })).toBe(false);
    expect(takesNote({ ...ready, machine: "removed" })).toBe(false);
  });
});

describe("changes that could not be read", () => {
  it("tells a folder outside git from a git command that failed", () => {
    expect(changesFailure("/Users/you/notes is not a git folder")).toBe("not-git");
    expect(changesFailure("git status did not answer in 20s")).toBe("failed");
  });
});
