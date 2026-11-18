import type { Mark } from "./glyphs";

type StillMark = Exclude<Mark, null | "working" | "archiving">;

/** The lit cells of each still state, numbered 0 to 8 from the top left, row by row. */
export const LIT: Record<StillMark, readonly number[]> = {
  done: [0, 1, 2, 3, 4, 5, 6, 7, 8],
  complete: [0, 1, 2, 3, 5, 6, 7, 8],
  needs: [1, 3, 4, 5, 7],
  idle: [4],
  failed: [0, 2, 4, 6, 8],
  unknown: [0, 2, 6, 8],
  sleeping: [0, 1, 2, 4, 6, 7, 8],
  "sleeping-done": [0, 1, 2, 4, 6, 7, 8],
};

export const cellX = (cell: number) => (cell % 3) * 3;

export const cellY = (cell: number) => Math.floor(cell / 3) * 3;

export const cellsPath = (cells: readonly number[]): string => cells.map((c) => `M${cellX(c)} ${cellY(c)}h3v3h-3z`).join("");
