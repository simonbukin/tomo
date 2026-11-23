import { analyze, frontField, particles, type Front, type Pixels } from "./sandField";
import { nextFrame } from "./capture";
import { createSandRenderer, type DeviceRect, type Motion, type SandRenderer } from "./sandGl";

export interface Rect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export interface SandMove {
  /** The part of the window that changes, in CSS pixels. Everything else is already in its new state. */
  readonly region: Rect;
  /** What the region showed, at device pixels. Null for a region that was empty. */
  readonly from: HTMLCanvasElement | null;
  /** What the region shows next. Null leaves the live window to show through where the old picture goes. */
  readonly to: () => Promise<HTMLCanvasElement | null>;
  readonly motion: Motion;
  readonly front: Front;
  /** Where the front starts and where grains with no start or end gather, in CSS pixels of the window. */
  readonly origin: { readonly x: number; readonly y: number };
  readonly ms: number;
  /** Called on the last frame, before the layer fades out over the live window. */
  readonly onArrive?: () => void;
}

export interface SandLayer {
  /** Plays a move; it resolves when the layer is clear again, or at once when the window cannot play it. */
  readonly play: (move: SandMove) => Promise<void>;
  /** What the layer shows now over `region`, when a move is under way there: the start of a move that interrupts it. */
  readonly snapshot: (region: Rect) => HTMLCanvasElement | null;
  readonly stop: () => void;
  /** Stops the move under way only when it plays over `region`. */
  readonly stopOver: (region: Rect) => void;
}

/** The size of a grain, in CSS pixels. */
const GRAIN = 2;
const HAND_OFF_MS = 110;

export const motionReduced = (): boolean => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

const sameRect = (a: Rect, b: Rect) => Math.abs(a.left - b.left) < 1 && Math.abs(a.top - b.top) < 1 && Math.abs(a.width - b.width) < 1 && Math.abs(a.height - b.height) < 1;

/** A picture at one pixel per CSS pixel, for the analysis. An empty region is all clear. */
function pixelsOf(source: HTMLCanvasElement | null, width: number, height: number): Pixels {
  if (!source) return { width, height, data: new Uint8ClampedArray(width * height * 4) };
  const c = document.createElement("canvas");
  c.width = width;
  c.height = height;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  if (!ctx) return { width, height, data: new Uint8ClampedArray(width * height * 4) };
  ctx.drawImage(source, 0, 0, width, height);
  return ctx.getImageData(0, 0, width, height);
}

/** The colour of `--accent` as the browser resolves it. */
const accent = (): string => {
  const probe = document.createElement("span");
  probe.style.color = "var(--accent)";
  document.body.appendChild(probe);
  const color = getComputedStyle(probe).color;
  probe.remove();
  return color;
};

/**
 * One transparent canvas over the whole window that plays sand moves. It stays hidden between moves. A grain may leave
 * the region on its way, to drain into a tab or a row, so the canvas covers the window and not only the region.
 */
export function createSandLayer(): SandLayer {
  let canvas: HTMLCanvasElement | null = null;
  let renderer: SandRenderer | null = null;
  let run = 0;
  let live: { readonly region: Rect; readonly device: DeviceRect } | null = null;

  const ensure = (): { canvas: HTMLCanvasElement; renderer: SandRenderer } | null => {
    const dpr = window.devicePixelRatio || 1;
    const width = Math.round(window.innerWidth * dpr), height = Math.round(window.innerHeight * dpr);
    if (!canvas) {
      canvas = document.createElement("canvas");
      canvas.className = "sand-layer";
      canvas.setAttribute("aria-hidden", "true");
      canvas.hidden = true;
      document.body.appendChild(canvas);
    }
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    try {
      renderer ??= createSandRenderer(canvas, accent());
    } catch (e) {
      console.warn("sand: no renderer", e);
      renderer = null;
    }
    return renderer ? { canvas, renderer } : null;
  };

  const hide = () => {
    live = null;
    if (!canvas) return;
    canvas.hidden = true;
    canvas.style.removeProperty("opacity");
    canvas.style.removeProperty("transition");
  };

  const stop = () => {
    run++;
    hide();
  };

  const play = async (move: SandMove): Promise<void> => {
    const mine = ++run;
    if (motionReduced()) return hide();
    const layer = ensure();
    if (!layer) return hide();
    const { canvas: c, renderer: r } = layer;
    const dpr = window.devicePixelRatio || 1;
    const { region } = move;
    const device: DeviceRect = { x: Math.round(region.left * dpr), y: Math.round(region.top * dpr), w: Math.max(1, Math.round(region.width * dpr)), h: Math.max(1, Math.round(region.height * dpr)) };
    c.style.removeProperty("transition");
    c.style.removeProperty("opacity");
    c.hidden = false;
    live = { region, device };
    try {
      r.still(device, move.from);
      const to = await move.to();
      if (mine !== run) return;
      const width = Math.max(1, Math.round(region.width)), height = Math.max(1, Math.round(region.height));
      const field = analyze(pixelsOf(move.from, width, height), pixelsOf(to, width, height), GRAIN);
      const origin: [number, number] = [move.origin.x - region.left, move.origin.y - region.top];
      const ord = frontField(move.front, field.gw, field.gh, GRAIN, origin);
      const grains = particles(field, ord, [origin[0] / GRAIN, origin[1] / GRAIN]);
      const ordCells = Uint8Array.from(field.detail, (v, i) => (i % 4 === 0 ? Math.round(ord[i / 4] * 255) : v));
      r.load(
        { from: move.from, to },
        { groundA: field.groundA, groundB: field.groundB, ord: ordCells, grains: grains.data },
        { region: device, step: GRAIN * dpr, grid: [field.gw, field.gh], motion: move.motion, origin: [origin[0] / GRAIN, origin[1] / GRAIN], count: grains.count },
      );
      const start = await nextFrame();
      for (let now = start; mine === run; now = await nextFrame()) {
        const p = Math.min(1, (now - start) / move.ms);
        r.draw(p);
        if (p >= 1) break;
      }
      if (mine !== run) return;
      move.onArrive?.();
      c.style.transition = `opacity ${HAND_OFF_MS}ms linear`;
      c.style.opacity = "0";
      await new Promise((resolve) => window.setTimeout(resolve, HAND_OFF_MS));
      if (mine === run) hide();
    } catch (e) {
      console.warn("sand: move failed", e);
      if (mine === run) hide();
    }
  };

  const snapshot = (region: Rect): HTMLCanvasElement | null => {
    if (!canvas || !live || !sameRect(live.region, region)) return null;
    const { device } = live;
    const copy = document.createElement("canvas");
    copy.width = device.w;
    copy.height = device.h;
    copy.getContext("2d")?.drawImage(canvas, device.x, device.y, device.w, device.h, 0, 0, device.w, device.h);
    return copy;
  };

  const stopOver = (region: Rect) => {
    if (live && sameRect(live.region, region)) stop();
  };

  return { play, snapshot, stop, stopOver };
}
