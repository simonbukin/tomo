import { describe, expect, it } from "vitest";
import { cellGround, mainGround, paletteColor, probes } from "./edgeGround";

const theme = { black: "#111111", brightWhite: "#fefefe" };
const cell = (kind: "default" | "rgb" | "palette", color = 0) => ({
  isBgDefault: () => kind === "default",
  isBgRGB: () => kind === "rgb",
  isBgPalette: () => kind === "palette",
  getBgColor: () => color,
});

describe("edge ground", () => {
  it("leaves the default ground to the theme", () => {
    expect(cellGround(cell("default"), theme)).toBeNull();
  });

  it("reads a truecolor ground as hex", () => {
    expect(cellGround(cell("rgb", 0x1e1e2e), theme)).toBe("#1e1e2e");
  });

  it("maps palette grounds through the theme's 16, the color cube and the gray ramp", () => {
    expect(cellGround(cell("palette", 0), theme)).toBe("#111111");
    expect(cellGround(cell("palette", 15), theme)).toBe("#fefefe");
    expect(paletteColor(16, theme)).toBe("rgb(0, 0, 0)");
    expect(paletteColor(231, theme)).toBe("rgb(255, 255, 255)");
    expect(paletteColor(232, theme)).toBe("rgb(8, 8, 8)");
  });

  it("takes the ground most of the screen shares, so a program's gutter in the default ground does not hide it", () => {
    expect(mainGround(["#24273a", "#24273a", null, "#24273a", "#24273a", "#363a4f", "#24273a", null, "#24273a"])).toBe("#24273a");
    expect(mainGround(["#24273a", null, null, null, "#363a4f", null, null, null, null])).toBeNull();
  });

  it("probes nine cells off the outer edge", () => {
    expect(probes(40, 100)).toHaveLength(9);
    expect(probes(40, 100)[0]).toEqual([2, 2]);
    expect(probes(40, 100)[8]).toEqual([37, 97]);
  });
});
