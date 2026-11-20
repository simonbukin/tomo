import { describe, expect, it } from "vitest";
import { flatSpaces, hasSpacesOn, heldList, orderKey, showMachineHeads, sidebarList, type SidebarOptions } from "./sidebarList";
import { aWorktree } from "./test-fixtures";
import type { HomeContext } from "./homeQuery";
import type { Worktree } from "./types";

const ctx: HomeContext = { repos: [{ id: "r1", name: "tomo" }, { id: "r2", name: "notes" }] as HomeContext["repos"], agents: [], attention: [], pulls: {}, machines: [], nowMs: 0 };
const opts = (over: Partial<SidebarOptions> = {}): SidebarOptions => ({ sort: "name", manualOrder: {}, pinned: [], machines: [], hiddenRepos: [], group: "machine", chips: [], showMain: true, inboxOnTop: true, pinnedOnTop: true, ...over });
const space = (id: string, over: Partial<Worktree> = {}) => aWorktree({ id, name: id.split("/").pop(), ...over });
const ids = (list: Worktree[]) => list.map((w) => w.id);

describe("the flat sidebar", () => {
  const open = [space("b", { repo_id: "r2" }), space("a"), space("c", { repo_id: "", kind: "loose" }), space("studio/z"), space("studio/y", { repo_id: "", kind: "loose" })];

  it("lists the spaces of each machine in one sorted list, with no repository groups", () => {
    const list = sidebarList(open, [], ctx, opts({ machines: ["studio"] }));
    expect(list.groups.map((m) => [m.machine, ids(m.spaces)])).toEqual([
      [null, ["a", "b", "c"]],
      ["studio", ["studio/y", "studio/z"]],
    ]);
  });

  it("puts the pinned spaces above the machines, in pin order for the manual sort, and does not repeat them", () => {
    const list = sidebarList(open, [], ctx, opts({ machines: ["studio"], pinned: ["studio/z", "c"], sort: "manual" }));
    expect(ids(list.pinned)).toEqual(["studio/z", "c"]);
    expect(ids(flatSpaces(list))).toEqual(["studio/z", "c", "b", "a", "studio/y"]);
    expect(ids(sidebarList(open, [], ctx, opts({ pinned: ["studio/z", "c"] })).pinned)).toEqual(["c", "studio/z"]);
  });

  it("knows a machine has spaces when they all sit in the Inbox or in Pinned", () => {
    const list = sidebarList([space("a"), space("studio/z")], [space("studio/z")], ctx, opts({ machines: ["studio", "lab"], pinned: ["a"] }));
    expect([null, "studio", "lab"].map((m) => hasSpacesOn(list, m))).toEqual([true, true, false]);
  });

  it("shows a space that needs you only in the needs-you list", () => {
    const list = sidebarList(open, [open[1]], ctx, opts());
    expect(ids(flatSpaces(list))).toEqual(["a", "b", "c"]);
    expect(ids(list.needs)).toEqual(["a"]);
    expect(ids(list.groups[0].spaces)).toEqual(["b", "c"]);
  });

  it("keeps the manual order of each machine, and reads an order saved per repository before", () => {
    expect(ids(sidebarList(open, [], ctx, opts({ sort: "manual", manualOrder: { [orderKey(null)]: ["c", "b", "a"] } })).groups[0].spaces)).toEqual(["c", "b", "a"]);
    expect(ids(sidebarList(open, [], ctx, opts({ sort: "manual", manualOrder: { r1: ["a"], r2: ["b"], spaces: ["c"] } })).groups[0].spaces)).toEqual(["a", "b", "c"]);
  });

  it("leaves out the spaces of a hidden repository, but never a loose space", () => {
    expect(ids(flatSpaces(sidebarList(open, [], ctx, opts({ hiddenRepos: ["r1", ""] }))))).toEqual(["b", "c"]);
  });

  it("holds each space in its place under the pointer, with its new data, and adds a new space at the end of its list", () => {
    const shown = sidebarList(open, [], ctx, opts());
    const waiting = { ...open[1], name: "a2" };
    const live = sidebarList([open[0], waiting, open[2], space("d")], [waiting], ctx, opts());
    const held = heldList(shown, live);
    expect(ids(held.needs)).toEqual([]);
    expect(ids(held.groups[0].spaces)).toEqual(["a", "b", "c", "d"]);
    expect(held.groups[0].spaces[0].name).toBe("a2");
    expect(ids(flatSpaces(heldList(shown, sidebarList([open[0]], [], ctx, opts()))))).toEqual(["b"]);
  });

  it("filters every part of the list with the chips, and can hide main branches", () => {
    const main = space("m", { is_main: true });
    const list = sidebarList([...open, main], [open[1]], ctx, opts({ chips: [{ field: "repo", negate: false, values: ["r1"] }] }));
    expect(ids(list.needs)).toEqual(["a"]);
    expect(ids(flatSpaces(list))).toEqual(["a", "m"]);
    expect(ids(flatSpaces(sidebarList([...open, main], [], ctx, opts({ showMain: false }))))).not.toContain("m");
  });

  it("groups by repo with a head per repo, and by nothing with one unnamed section", () => {
    const byRepo = sidebarList(open, [], ctx, opts({ group: "repo" }));
    expect(byRepo.groups.map((g) => [g.label, ids(g.spaces)])).toEqual([
      ["notes", ["b"]],
      ["tomo", ["a", "studio/z"]],
      ["no repo", ["c", "studio/y"]],
    ]);
    expect(byRepo.groups.every((g) => g.machine === undefined)).toBe(true);
    expect(sidebarList(open, [], ctx, opts({ group: "none" })).groups.map((g) => g.label)).toEqual([""]);
  });

  it("keeps a space that needs you, or a pinned one, in its section when it is not to go on top", () => {
    const list = sidebarList(open, [open[1]], ctx, opts({ inboxOnTop: false, pinnedOnTop: false, pinned: ["b"] }));
    expect([ids(list.needs), ids(list.pinned)]).toEqual([[], []]);
    expect(ids(list.groups[0].spaces)).toEqual(["a", "b", "c"]);
  });

  it("holds a space in its old section under the pointer when it moves to another one", () => {
    const shown = sidebarList(open, [], ctx, opts({ group: "repo" }));
    const moved = { ...open[0], repo_id: "r1" };
    const held = heldList(shown, sidebarList([moved, ...open.slice(1)], [], ctx, opts({ group: "repo" })));
    expect(held.groups.map((g) => [g.label, ids(g.spaces)])).toEqual([
      ["notes", ["b"]],
      ["tomo", ["a", "studio/z"]],
      ["no repo", ["c", "studio/y"]],
    ]);
  });

  it("shows the machine heads only when there is another machine", () => {
    expect(showMachineHeads(sidebarList(open, [], ctx, opts()))).toBe(false);
    expect(showMachineHeads(sidebarList(open, [], ctx, opts({ machines: ["studio"] })))).toBe(true);
  });
});
