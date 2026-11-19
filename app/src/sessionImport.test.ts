import { describe, expect, it } from "vitest";
import { chosenSession, filterSessions, groupByFolder, importableRows, moveSelection, sessionKey, splitFolder } from "./sessionImport";
import type { ScannedSession } from "./types";

const session = (over: Partial<ScannedSession>): ScannedSession => ({
  kind: "claude",
  session_id: "s",
  folder: "/w/app",
  folder_exists: true,
  title: null,
  branch: null,
  updated_at_ms: 0,
  turns: 1,
  worktree_id: null,
  ...over,
});

const list = [
  session({ session_id: "a1", folder: "/w/app", updated_at_ms: 10, title: "Fix the login" }),
  session({ session_id: "b1", folder: "/w/api", updated_at_ms: 30, kind: "codex", title: "Add rate limits", worktree_id: "studio/0123456789ab" }),
  session({ session_id: "a2", folder: "/w/app", updated_at_ms: 40, title: "Dark mode" }),
  session({ session_id: "g1", folder: "/gone", updated_at_ms: 50, folder_exists: false }),
];

describe("session import list", () => {
  it("groups by folder, the folder with the newest session first, and the newest first in each folder", () => {
    const groups = groupByFolder(list);
    expect(groups.map((g) => [g.folder, g.sessions.map((s) => s.session_id)])).toEqual([
      ["/gone", ["g1"]],
      ["/w/app", ["a2", "a1"]],
      ["/w/api", ["b1"]],
    ]);
    expect(groups[2].spaceId).toBe("studio/0123456789ab");
    expect(groups[0].exists).toBe(false);
  });

  it("filters by every word, in the folder, the title, the agent or the id", () => {
    expect(filterSessions(list, "app dark").map((s) => s.session_id)).toEqual(["a2"]);
    expect(filterSessions(list, "CODEX").map((s) => s.session_id)).toEqual(["b1"]);
    expect(filterSessions(list, "a1").map((s) => s.session_id)).toEqual(["a1"]);
    expect(filterSessions(list, "  ")).toHaveLength(4);
    expect(filterSessions(list, "nothing")).toEqual([]);
  });

  it("moves the selection over the sessions that can be imported, in screen order", () => {
    const rows = importableRows(groupByFolder(list));
    expect(rows.map((s) => s.session_id)).toEqual(["a2", "a1", "b1"]);
    const key = (id: string) => sessionKey(rows.find((s) => s.session_id === id)!);
    expect(moveSelection(rows, null, 1)).toBe(key("a2"));
    expect(moveSelection(rows, key("a2"), 1)).toBe(key("a1"));
    expect(moveSelection(rows, key("b1"), 1)).toBe(key("b1"));
    expect(moveSelection(rows, key("a2"), -1)).toBe(key("a2"));
    expect(moveSelection(rows, "codex:filtered-out", 1)).toBe(key("a2"));
    expect(moveSelection([], key("a2"), 1)).toBeNull();
  });

  it("imports the selected session on Enter, else the first", () => {
    const rows = importableRows(groupByFolder(list));
    expect(chosenSession(rows, sessionKey(rows[1]))?.session_id).toBe("a1");
    expect(chosenSession(rows, null)?.session_id).toBe("a2");
    expect(chosenSession([], null)).toBeNull();
  });

  it("splits a folder into its name and the folders above it", () => {
    expect(splitFolder("/Users/me/Projects/tomo")).toEqual({ name: "tomo", parent: "/Users/me/Projects/" });
    expect(splitFolder("/srv/app/")).toEqual({ name: "app", parent: "/srv/" });
    expect(splitFolder("/srv")).toEqual({ name: "srv", parent: "/" });
    expect(splitFolder("/")).toEqual({ name: "/", parent: "" });
  });
});
