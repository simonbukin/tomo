import { describe, expect, it } from "vitest";
import { moveHunk, parseDiff } from "./diffModel";

const DIFF = `diff --git a/app/src/styles/sidebar.css b/app/src/styles/sidebar.css
index 1..2 100644
--- a/app/src/styles/sidebar.css
+++ b/app/src/styles/sidebar.css
@@ -18,3 +18,4 @@ .row
-  padding: 6px 8px;
+  padding: 8px 10px;
+  min-height: 44px;
   border-radius: 8px;
@@ -40 +41 @@
-a
\\ No newline at end of file
+b
`;

describe("parseDiff", () => {
  it("keeps each line's number on its own side and drops the file header", () => {
    const hunks = parseDiff(DIFF);
    expect(hunks.map((h) => h.section)).toEqual([".row", ""]);
    expect(hunks[0].lines).toEqual([
      { kind: "del", text: "  padding: 6px 8px;", line: 18 },
      { kind: "add", text: "  padding: 8px 10px;", line: 18 },
      { kind: "add", text: "  min-height: 44px;", line: 19 },
      { kind: "context", text: "  border-radius: 8px;", line: 20 },
    ]);
    expect(hunks[1].lines).toEqual([
      { kind: "del", text: "a", line: 40 },
      { kind: "add", text: "b", line: 41 },
    ]);
  });

  it("reads an empty diff and a binary note as no hunks", () => {
    expect(parseDiff("")).toEqual([]);
    expect(parseDiff("Binary files a/x.png and b/x.png differ\n")).toEqual([]);
  });
});

describe("moveHunk", () => {
  it("steps one hunk and stops at both ends", () => {
    expect(moveHunk(3, 0, 1)).toBe(1);
    expect(moveHunk(3, 2, 1)).toBe(2);
    expect(moveHunk(3, 0, -1)).toBe(0);
    expect(moveHunk(0, 0, 1)).toBe(0);
  });
});
