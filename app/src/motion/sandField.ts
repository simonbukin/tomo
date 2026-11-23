/**
 * The pure half of a sand move. Two pictures of one region, at one pixel per CSS pixel, become a grid of cells: a
 * cell that does not change stays put, a changed cell of one flat colour turns over in place, and a changed cell with
 * an edge or a letter in it is a grain that flies from where it was to where the new picture needs one.
 */

export interface Pixels {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;
}

export type Front = "iris" | "aperture";
export type Point = readonly [number, number];

export interface Field {
  readonly gw: number;
  readonly gh: number;
  /** The cells with detail in the old picture, in reading order. */
  readonly la: readonly number[];
  /** The cells with detail in the new picture, in reading order. */
  readonly lb: readonly number[];
  /** Per cell, RGBA: the colour under the detail of the old picture. */
  readonly groundA: Uint8Array;
  readonly groundB: Uint8Array;
  /** Per cell, 255 where the old (index 1 of RGBA) or the new (index 2) picture has detail. */
  readonly detail: Uint8Array;
}

const CHANGED = 6;
const FLAT = 9;

const near = (d: Uint8ClampedArray, i: number, j: number, limit: number) =>
  Math.abs(d[i] - d[j]) + Math.abs(d[i + 1] - d[j + 1]) + Math.abs(d[i + 2] - d[j + 2]) + Math.abs(d[i + 3] - d[j + 3]) <= limit;

/** The colour that most of a cell's corners share: what is under the detail in it. */
function cellGround(p: Pixels, x0: number, y0: number, x1: number, y1: number): number {
  const corners = [(y0 * p.width + x0) * 4, (y0 * p.width + x1) * 4, (y1 * p.width + x0) * 4, (y1 * p.width + x1) * 4];
  return corners.map((i) => [i, corners.filter((j) => near(p.data, i, j, FLAT)).length]).sort((a, b) => b[1] - a[1])[0][0];
}

export function analyze(a: Pixels, b: Pixels, step: number): Field {
  const { width, height } = a;
  const gw = Math.ceil(width / step);
  const gh = Math.ceil(height / step);
  const groundA = new Uint8Array(gw * gh * 4);
  const groundB = new Uint8Array(gw * gh * 4);
  const detail = new Uint8Array(gw * gh * 4);
  const la: number[] = [];
  const lb: number[] = [];
  const A = a.data;
  const B = b.data;
  for (let cy = 0; cy < gh; cy++) {
    for (let cx = 0; cx < gw; cx++) {
      const x0 = cx * step, y0 = cy * step;
      const x1 = Math.min(x0 + step, width) - 1, y1 = Math.min(y0 + step, height) - 1;
      const first = (y0 * width + x0) * 4;
      let changed = false, flatA = true, flatB = true;
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const j = (y * width + x) * 4;
          if (!changed && Math.abs(A[j] - B[j]) + Math.abs(A[j + 1] - B[j + 1]) + Math.abs(A[j + 2] - B[j + 2]) + Math.abs(A[j + 3] - B[j + 3]) > CHANGED) changed = true;
          if (flatA && !near(A, j, first, FLAT)) flatA = false;
          if (flatB && !near(B, j, first, FLAT)) flatB = false;
        }
      }
      if (!changed) continue;
      const cell = cy * gw + cx;
      const ga = cellGround(a, x0, y0, x1, y1);
      const gb = cellGround(b, x0, y0, x1, y1);
      groundA.set(A.subarray(ga, ga + 4), cell * 4);
      groundB.set(B.subarray(gb, gb + 4), cell * 4);
      if (!flatA) {
        la.push(cell);
        detail[cell * 4 + 1] = 255;
      }
      if (!flatB) {
        lb.push(cell);
        detail[cell * 4 + 2] = 255;
      }
    }
  }
  return { gw, gh, la, lb, groundA, groundB, detail };
}

const FRONTS: Readonly<Record<Front, (x: number, y: number, o: Point) => number>> = {
  aperture: (x, y, o) => {
    const dx = x - o[0], dy = y - o[1], a = Math.hypot(dx, dy) * 0.00625;
    const rx = dx * Math.cos(a) - dy * Math.sin(a), ry = dx * Math.sin(a) + dy * Math.cos(a);
    return Math.max(Math.abs(rx) * 0.866 + Math.abs(ry) * 0.5, Math.abs(ry));
  },
  iris: (x, y, o) => Math.hypot(x - o[0], y - o[1]),
};

/** When the front reaches each cell, from 0 to 1. `unit` is the size of a cell and `origin` is in the same units as it. */
export function frontField(front: Front, gw: number, gh: number, unit: number, origin: Point): Float32Array {
  const f = FRONTS[front];
  const raw = Float32Array.from({ length: gw * gh }, (_, i) => f(((i % gw) + 0.5) * unit, (Math.floor(i / gw) + 0.5) * unit, origin));
  const lo = raw.reduce((m, v) => Math.min(m, v), Infinity);
  const hi = raw.reduce((m, v) => Math.max(m, v), -Infinity);
  return raw.map((v) => (v - lo) / (hi - lo || 1));
}

const seeded = (start: number) => {
  let seed = start;
  return () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
};

/** Floats per grain: start xy, end xy, has-start, has-end, 2 spare, 4 random, start order, end order. */
export const STRIDE = 14;
const CLOUD_CELLS = 18;

/**
 * One grain for each detail cell on the busier side. The two lists pair up in reading order, so text moves as text.
 * A grain with nothing to leave from or land on starts or ends in a small cloud at `origin`, in cells.
 */
export function particles(field: Field, ord: Float32Array, origin: Point): { readonly count: number; readonly data: Float32Array } {
  const { gw, la, lb } = field;
  const n = Math.max(la.length, lb.length);
  const rand = seeded(11);
  const xy = (i: number): Point => [i % gw, Math.floor(i / gw)];
  const cloud = (): Point => {
    const a = rand() * Math.PI * 2, r = Math.sqrt(rand()) * CLOUD_CELLS;
    return [origin[0] + Math.cos(a) * r, origin[1] + Math.sin(a) * r];
  };
  const data = new Float32Array(n * STRIDE);
  for (let k = 0; k < n; k++) {
    const ia = la.length ? la[Math.floor((k * la.length) / n)] : -1;
    const ib = lb.length ? lb[Math.floor((k * lb.length) / n)] : -1;
    const s = ia >= 0 ? xy(ia) : cloud();
    const e = ib >= 0 ? xy(ib) : cloud();
    data.set([s[0], s[1], e[0], e[1], ia >= 0 ? 1 : 0, ib >= 0 ? 1 : 0, 0, 0, rand(), rand(), rand(), rand(), ia >= 0 ? ord[ia] : 0, ib >= 0 ? ord[ib] : 0], k * STRIDE);
  }
  return { count: n, data };
}
