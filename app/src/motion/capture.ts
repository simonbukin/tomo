import type { Rect } from "./sandLayer";

/** The WebGL canvas of a terminal. Its other canvases, like the link layer, carry a class. */
const TERMINAL_CANVAS = ".xterm-screen canvas:not([class])";

export interface Screen {
  readonly canvas: HTMLCanvasElement;
  readonly rect: Rect;
}

const rectOf = (el: Element): Rect => {
  const r = el.getBoundingClientRect();
  return { left: r.left, top: r.top, width: r.width, height: r.height };
};

/** The terminal of the pane on screen. Its drawing buffer is kept (see TerminalPane), so it can be read at any time. */
export function visibleScreen(): Screen | null {
  const canvas = document.querySelector<HTMLCanvasElement>(`main.center .layout-root:not([data-hidden]) ${TERMINAL_CANVAS}`);
  if (!canvas || canvas.width < 4 || canvas.height < 4) return null;
  const rect = rectOf(canvas);
  return rect.width < 4 || rect.height < 4 ? null : { canvas, rect };
}

export function copyOf(source: HTMLCanvasElement): HTMLCanvasElement {
  const copy = document.createElement("canvas");
  copy.width = source.width;
  copy.height = source.height;
  copy.getContext("2d")?.drawImage(source, 0, 0);
  return copy;
}

/** One colour over a region of `width` by `height` device pixels. */
export function flat(width: number, height: number, color: string): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = width;
  c.height = height;
  const ctx = c.getContext("2d");
  if (ctx) {
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, width, height);
  }
  return c;
}

/** The background of a terminal, as xterm paints its viewport. */
export const terminalBackground = (canvas: HTMLCanvasElement): string => {
  const viewport = canvas.closest(".xterm")?.querySelector(".xterm-viewport");
  return viewport ? getComputedStyle(viewport).backgroundColor : "transparent";
};

export const nextFrame = () => new Promise<number>((resolve) => requestAnimationFrame(resolve));
export const wait = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

/**
 * The terminal on screen once it has drawn: a shown tab draws on the next frame or the one after. Null when no
 * terminal shows up in `maxMs`, as for an editor or a space that is still opening.
 */
export async function settledScreen(frames = 2, maxMs = 260): Promise<HTMLCanvasElement | null> {
  const start = performance.now();
  for (let f = 1; ; f++) {
    await nextFrame();
    const screen = visibleScreen();
    if (screen && f >= frames) return copyOf(screen.canvas);
    if (performance.now() - start > maxMs) return null;
  }
}

export async function waitForScreen(maxMs: number): Promise<Screen | null> {
  const start = performance.now();
  for (;;) {
    const screen = visibleScreen();
    if (screen || performance.now() - start > maxMs) return screen;
    await nextFrame();
  }
}

const centre = (el: Element | null): { x: number; y: number } | null => {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return r.width || r.height ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null;
};

export const tabCentre = (tabId: string) => centre(document.querySelector(`.tabbar [data-tab-id="${CSS.escape(tabId)}"]`));

export const spaceRowCentre = (worktreeId: string) =>
  [...document.querySelectorAll(`[data-flip="${CSS.escape(worktreeId)}"], [data-flip="inbox:${CSS.escape(worktreeId)}"]`)].map(centre).find((p) => p !== null) ?? null;
