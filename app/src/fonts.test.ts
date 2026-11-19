import { describe, expect, it, vi } from "vitest";
import { BUNDLED_FACES, bundledFontsLoaded } from "./fonts";

describe("bundled fonts before the first render", () => {
  it("asks for every bundled face and resolves when they are loaded", async () => {
    const load = vi.fn((_face: string) => Promise.resolve([] as FontFace[]));
    await bundledFontsLoaded({ load }, 10_000);
    expect(load.mock.calls.map(([face]) => face)).toEqual(BUNDLED_FACES);
  });

  it("still resolves when a face fails or never loads", async () => {
    await expect(bundledFontsLoaded({ load: () => Promise.reject(new Error("no font")) }, 10_000)).resolves.toBeUndefined();
    await expect(bundledFontsLoaded({ load: () => new Promise<FontFace[]>(() => {}) }, 5)).resolves.toBeUndefined();
  });
});
