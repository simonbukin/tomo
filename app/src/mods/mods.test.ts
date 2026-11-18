import { describe, expect, it } from "vitest";
import { getState } from "../store";
import { parseMeta } from "./runtime";
import { isOn } from "./state";
import { modInput, parseNode, type ModNode } from "./tree";

describe("parseNode", () => {
  it("keeps the fields a node type knows and drops the rest", () => {
    expect(parseNode({ type: "text", text: "hi", tone: "working", mono: true, onclick: "alert(1)" })).toEqual({
      type: "text",
      text: "hi",
      tone: "working",
      mono: true,
      bold: undefined,
      size: undefined,
      hint: undefined,
    });
    expect(parseNode({ type: "script", src: "x" })).toBeNull();
    expect(parseNode("text")).toBeNull();
  });

  it("drops unknown children, caps a meter, and refuses a URL that is not http", () => {
    const node = parseNode({ type: "row", children: [{ type: "nope" }, { type: "meter", value: 7 }, { type: "button", label: "x", open: "javascript:alert(1)" }] });
    expect(node?.type === "row" && node.children.map((c) => c.type)).toEqual(["meter", "button"]);
    expect(node?.type === "row" && node.children[0]).toMatchObject({ value: 1 });
    expect(node?.type === "row" && node.children[1]).toMatchObject({ click: null });
    expect(parseNode({ type: "button", open: "https://example.com" })).toMatchObject({ click: { open: "https://example.com" } });
  });

  it("stops at a depth, so a deep tree cannot hang the window", () => {
    const deep = Array.from({ length: 40 }).reduce<object>((inner) => ({ type: "col", children: [inner] }), { type: "spacer" });
    const depth = (n: unknown): number => (n && typeof n === "object" && "children" in n ? 1 + Math.max(0, ...(n.children as unknown[]).map(depth)) : 0);
    expect(depth(parseNode(deep))).toBeLessThanOrEqual(13);
  });

  it("caps the whole tree at 2000 nodes, however wide each level is", () => {
    const wide = (d: number): unknown => ({ type: "col", children: d === 0 ? [] : Array.from({ length: 200 }, () => wide(d - 1)) });
    const count = (n: ModNode | null): number => (n === null ? 0 : 1 + ("children" in n ? n.children.reduce((sum, c) => sum + count(c), 0) : 0));
    expect(count(parseNode(wide(3)))).toBe(2000);
  });
});

describe("parseMeta", () => {
  it("falls back to status and the file name, and keeps a timer of at least a second", () => {
    expect(parseMeta({}, "my-mod")).toEqual({ slot: "status", title: "my mod", refreshMs: null, counts: false });
    expect(parseMeta({ slot: "view", title: " Board ", refreshMs: 10, counts: true }, "x")).toEqual({ slot: "view", title: "Board", refreshMs: 1000, counts: true });
  });
});

describe("isOn", () => {
  it("turns your own mods on and the built-in examples off, until you set a switch", () => {
    const ui = (modsOn: Record<string, boolean>) => ({ ui: { ...getState().ui, modsOn } });
    expect(isOn(ui({}), { name: "mine", builtin: false })).toBe(true);
    expect(isOn(ui({}), { name: "clock", builtin: true })).toBe(false);
    expect(isOn(ui({ clock: true, mine: false }), { name: "clock", builtin: true })).toBe(true);
    expect(isOn(ui({ clock: true, mine: false }), { name: "mine", builtin: false })).toBe(false);
  });
});

describe("modInput", () => {
  it("gives names, states, git counts, and ports, and never a path", () => {
    const s = {
      ...getState(),
      repos: [{ id: "r", name: "acme", path: "/Users/me/acme", exists: true }],
      worktrees: [{ id: "w", name: "retry", repo_id: "r", path: "/Users/me/acme-retry", branch: "ENG-12", archived_at_ms: null, metadata: { display_name: null, tags: [] }, git: { files_changed: 2, untracked: 1, insertions: 5, deletions: 1, ahead: 1, behind: 0, conflicts: 0 } }],
      endpoints: { w: [{ port: 3000, host: "127.0.0.1", label: null, process: "node", status: 200 }] },
      ui: { ...getState().ui, view: "worktree", activeWorktreeId: "w" },
    } as never;
    const input = modInput(s, "dark", 5, "w");
    expect(input.worktree).toMatchObject({ name: "retry", repo: "acme", open: true, git: { files: 3, added: 5, removed: 1 } });
    expect(input.worktree?.servers).toEqual([{ port: 3000, url: "http://127.0.0.1:3000", label: null, process: "node", serves: true }]);
    expect(JSON.stringify(input)).not.toContain("/Users/me");
  });
});
