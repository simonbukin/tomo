import { describe, expect, it } from "vitest";
import { candidatePaths, findLinks, linkTip, resolvePath } from "./links";

const texts = (line: string) => findLinks(line).map((l) => line.slice(l.start, l.end));

describe("findLinks", () => {
  it("finds URLs and drops trailing punctuation", () => {
    expect(findLinks("ready on http://localhost:3000.")).toEqual([{ kind: "url", start: 9, end: 30, url: "http://localhost:3000" }]);
    expect(texts("see (https://example.com/a?b=1) now")).toEqual(["https://example.com/a?b=1"]);
  });

  it("finds path:line and path:line:col", () => {
    expect(findLinks("src/components/Foo.tsx:182")).toEqual([{ kind: "file", start: 0, end: 26, path: "src/components/Foo.tsx", line: 182, col: null }]);
    expect(findLinks("  --> /Users/me/foo.rs:44:3")[0]).toMatchObject({ path: "/Users/me/foo.rs", line: 44, col: 3 });
    expect(texts("at run (./lib/a.ts:1:9)")).toEqual(["./lib/a.ts:1:9"]);
    expect(texts("~/notes/todo.md:2, and README.md:10.")).toEqual(["~/notes/todo.md:2", "README.md:10"]);
  });

  it("finds bare paths and drops the full stop that ends a sentence", () => {
    expect(findLinks("edited src/app.tsx and ./README.md.")).toEqual([
      { kind: "file", start: 7, end: 18, path: "src/app.tsx", line: null, col: null },
      { kind: "file", start: 23, end: 34, path: "./README.md", line: null, col: null },
    ]);
    expect(texts("wrote /tmp/out, see docs/")).toEqual(["/tmp/out"]);
    expect(texts("no paths in plain words or 3.14 or a:b")).toEqual([]);
  });

  it("ignores times, host ports, versions, and the port inside a URL", () => {
    expect(findLinks("12:30:45 localhost:3000 v1.2.3:4 line:0")).toEqual([]);
    expect(texts("http://example.com:8080/x.js:3")).toEqual(["http://example.com:8080/x.js:3"]);
    expect(findLinks("foo.ts:12abc")).toEqual([]);
  });
});

describe("resolvePath", () => {
  it("resolves relative paths against the pane cwd", () => {
    expect(resolvePath("src/a.ts", "/w/app", null)).toBe("/w/app/src/a.ts");
    expect(resolvePath("./src/../b.ts", "/w/app/", null)).toBe("/w/app/b.ts");
    expect(resolvePath("../../../../x", "/w/app", null)).toBe("/x");
  });

  it("keeps absolute paths and expands ~ only with a home", () => {
    expect(resolvePath("/etc//hosts", "/w", null)).toBe("/etc/hosts");
    expect(resolvePath("~/n.md", "/w", "/Users/me")).toBe("/Users/me/n.md");
    expect(resolvePath("~/n.md", "/w", null)).toBeNull();
  });
});

describe("candidatePaths", () => {
  it("tries the pane cwd, then the worktree root, without repeats", () => {
    expect(candidatePaths("src/a.ts", "/w/app", "/w", null)).toEqual(["/w/app/src/a.ts", "/w/src/a.ts"]);
    expect(candidatePaths("src/a.ts", "/w", "/w", null)).toEqual(["/w/src/a.ts"]);
    expect(candidatePaths("src/a.ts", "/w", null, null)).toEqual(["/w/src/a.ts"]);
  });

  it("keeps an absolute or home path to one place", () => {
    expect(candidatePaths("/etc/hosts", "/w/app", "/w", null)).toEqual(["/etc/hosts"]);
    expect(candidatePaths("~/n.md", "/w/app", "/w", "/Users/me")).toEqual(["/Users/me/n.md"]);
    expect(candidatePaths("~/n.md", "/w/app", "/w", null)).toEqual([]);
  });
});

describe("linkTip", () => {
  const file = (line: number | null) => ({ kind: "file" as const, start: 0, end: 1, path: "/w/app/src/Sidebar.test.tsx", line, col: null });
  it("says where a click goes", () => {
    expect(linkTip(file(42), { kind: "editor", editor: "Zed" })).toBe("⌘-click opens line 42 in Zed");
    expect(linkTip(file(null), { kind: "tomo" })).toBe("⌘-click opens it in Tomo");
    expect(linkTip(file(7), { kind: "machine", editor: "Zed", machine: "jimbo" })).toBe("⌘-click opens line 7 in Zed on jimbo");
    expect(linkTip({ kind: "url", start: 0, end: 1, url: "https://github.com/acme/tomo/pull/412" }, { kind: "browser" })).toBe("⌘-click opens github.com ↗");
  });
});
