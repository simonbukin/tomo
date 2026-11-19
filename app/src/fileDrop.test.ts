import { describe, expect, it } from "vitest";
import { containsPoint, cssPoint, dropText, dropZoneText, shellEscape, takesDrop } from "./fileDrop";

describe("shellEscape", () => {
  it("leaves plain paths alone", () => {
    expect(shellEscape("/Users/me/src/app.tsx")).toBe("/Users/me/src/app.tsx");
  });

  it("quotes spaces, quotes, globs, and non-ASCII names", () => {
    expect(shellEscape("/Users/me/My Files/a.png")).toBe("'/Users/me/My Files/a.png'");
    expect(shellEscape("/tmp/it's")).toBe("'/tmp/it'\\''s'");
    expect(shellEscape("/tmp/*$(rm)")).toBe("'/tmp/*$(rm)'");
    expect(shellEscape("/tmp/日本.txt")).toBe("'/tmp/日本.txt'");
  });
});

describe("dropText", () => {
  it("joins several paths with a trailing space", () => {
    expect(dropText(["/a", "/b c"])).toBe("/a '/b c' ");
    expect(dropText([])).toBe("");
  });
});

describe("drop hit test", () => {
  it("converts view points through the zoom only", () => {
    expect(cssPoint({ x: 400, y: 200 }, 1.25)).toEqual({ x: 320, y: 160 });
    expect(cssPoint({ x: 400, y: 200 }, 1)).toEqual({ x: 400, y: 200 });
    expect(cssPoint({ x: 10, y: 10 }, 0)).toEqual({ x: 10, y: 10 });
  });

  it("hits only inside a visible rect", () => {
    const rect = { left: 100, top: 50, right: 300, bottom: 150 };
    expect(containsPoint(rect, { x: 100, y: 50 })).toBe(true);
    expect(containsPoint(rect, { x: 300, y: 100 })).toBe(false);
    expect(containsPoint({ left: 0, top: 0, right: 0, bottom: 0 }, { x: 0, y: 0 })).toBe(false);
  });
});

describe("dropZoneText", () => {
  it("says how many paths a drop types", () => {
    expect(dropZoneText(1)).toBe("Drop to type 1 path");
    expect(dropZoneText(2)).toBe("Drop to type 2 paths");
  });
});

describe("takesDrop", () => {
  it("takes files only on the pane on screen, under the pointer, while it takes keys", () => {
    expect(takesDrop({ shown: true, inert: false, over: true })).toBe(true);
    expect(takesDrop({ shown: false, inert: false, over: true })).toBe(false);
    expect(takesDrop({ shown: true, inert: true, over: true })).toBe(false);
    expect(takesDrop({ shown: true, inert: false, over: false })).toBe(false);
  });
});
