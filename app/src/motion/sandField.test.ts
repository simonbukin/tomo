import { describe, expect, it } from "vitest";
import { analyze, frontField, particles, STRIDE, type Pixels } from "./sandField";

const BG = [10, 10, 10, 255];
const INK = [230, 230, 230, 255];

/** A picture of `width` by `height` in the background colour, with ink on the listed pixels. */
const picture = (width: number, height: number, ink: [number, number][] = []): Pixels => {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) data.set(BG, i * 4);
  ink.forEach(([x, y]) => data.set(INK, (y * width + x) * 4));
  return { width, height, data };
};

describe("analyze", () => {
  it("finds nothing to move between equal pictures", () => {
    const f = analyze(picture(8, 8, [[1, 1]]), picture(8, 8, [[1, 1]]), 2);
    expect([f.gw, f.gh, f.la.length, f.lb.length]).toEqual([4, 4, 0, 0]);
  });

  it("makes grains of the cells with detail, and keeps the colour under them", () => {
    const f = analyze(picture(8, 8, [[1, 1]]), picture(8, 8, [[6, 6]]), 2);
    expect(f.la).toEqual([0]);
    expect(f.lb).toEqual([15]);
    expect([...f.groundA.subarray(0, 4)]).toEqual(BG);
    expect(f.detail[1]).toBe(255);
    expect(f.detail[15 * 4 + 2]).toBe(255);
  });

  it("turns a changed flat cell over in place, with no grain", () => {
    const clear: Pixels = { width: 4, height: 4, data: new Uint8ClampedArray(64) };
    const f = analyze(clear, picture(4, 4), 2);
    expect([f.la.length, f.lb.length]).toEqual([0, 0]);
    expect([...f.groundB.subarray(0, 4)]).toEqual(BG);
  });
});

describe("frontField", () => {
  it("runs from 0 at the origin to 1 at the far corner", () => {
    const f = frontField("iris", 4, 4, 2, [0, 0]);
    expect(f[0]).toBe(0);
    expect(f[15]).toBe(1);
  });
});

describe("particles", () => {
  it("pairs old and new detail in reading order, and sends the spare ones to the origin", () => {
    const f = analyze(picture(8, 8, [[1, 1], [5, 1]]), picture(8, 8, [[1, 5]]), 2);
    const p = particles(f, frontField("iris", f.gw, f.gh, 2, [0, 0]), [0, 0]);
    expect(p.count).toBe(2);
    expect([...p.data.subarray(0, 6)]).toEqual([0, 0, 0, 2, 1, 1]);
    expect([...p.data.subarray(STRIDE, STRIDE + 6)]).toEqual([2, 0, 0, 2, 1, 1]);
  });
});
