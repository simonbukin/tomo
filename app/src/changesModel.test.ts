import { describe, expect, it } from "vitest";
import type { ChangedFile } from "./generated";
import { changesText, remoteOf, seenText, splitPath, totals } from "./changesModel";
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
