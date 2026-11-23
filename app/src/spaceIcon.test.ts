import { describe, expect, it } from "vitest";
import { FIRST_ICONS, iconKey, iconName, searchIcons } from "./spaceIcon";

describe("icon names", () => {
  it("reads Lucide's kebab names and the keys of the set", () => {
    expect(iconKey("git-branch")).toBe(iconKey("GitBranch"));
    expect(iconKey("building-2")).toBe(iconKey("Building2"));
    expect(iconKey(" rocket ")).toBe("rocket");
    expect(iconName("GitBranch")).toBe("git-branch");
    expect(iconName("Building2")).toBe("building-2");
    expect(iconName("AArrowDown")).toBe("a-arrow-down");
    expect(iconKey(iconName("ArrowDownAZ"))).toBe(iconKey("ArrowDownAZ"));
  });
});

describe("searchIcons", () => {
  const names = ["rocket", "rock", "git-branch", "git-pull-request", "branch-x", "code", "square-code"];

  it("puts the exact name, then a start, then a word, then anything that holds it", () => {
    expect(searchIcons(names, "rock", 10)).toEqual(["rock", "rocket"]);
    expect(searchIcons(names, "branch", 10)).toEqual(["branch-x", "git-branch"]);
    expect(searchIcons(names, "code", 10)).toEqual(["code", "square-code"]);
    expect(searchIcons(names, "git pull", 10)).toEqual(["git-pull-request"]);
  });

  it("starts with the first icons when nothing is typed", () => {
    expect(searchIcons(names, "", 3)).toEqual(FIRST_ICONS.filter((n) => names.includes(n)).slice(0, 3));
  });
});
