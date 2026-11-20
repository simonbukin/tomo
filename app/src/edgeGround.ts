import type { IBufferCell, ITheme, Terminal } from "@xterm/xterm";

const ANSI_KEYS = ["black", "red", "green", "yellow", "blue", "magenta", "cyan", "white", "brightBlack", "brightRed", "brightGreen", "brightYellow", "brightBlue", "brightMagenta", "brightCyan", "brightWhite"] as const;

const hex = (n: number) => `#${n.toString(16).padStart(6, "0")}`;
const CUBE = [0, 95, 135, 175, 215, 255];

/** The 256-color palette entry `i` as CSS: the theme's 16, then the 6×6×6 cube, then the gray ramp. */
export function paletteColor(i: number, theme: ITheme): string | null {
  if (i < 16) return theme[ANSI_KEYS[i]] ?? null;
  if (i < 232) {
    const n = i - 16;
    return `rgb(${CUBE[Math.floor(n / 36)]}, ${CUBE[Math.floor(n / 6) % 6]}, ${CUBE[n % 6]})`;
  }
  const g = 8 + (i - 232) * 10;
  return `rgb(${g}, ${g}, ${g})`;
}

/** The background a cell paints, or null for the terminal's own default. */
export function cellGround(cell: Pick<IBufferCell, "isBgDefault" | "isBgRGB" | "isBgPalette" | "getBgColor">, theme: ITheme): string | null {
  if (cell.isBgDefault()) return null;
  if (cell.isBgRGB()) return hex(cell.getBgColor());
  if (cell.isBgPalette()) return paletteColor(cell.getBgColor(), theme);
  return null;
}

/**
 * Paints the pane's padding with the ground a full-screen program draws, as Ghostty's `window-padding-color = extend`
 * does, so an app like OpenCode reaches the pane's rounded edge instead of sitting in a band of another color. The shell
 * screen keeps the theme ground. Returns the cleanup.
 */
export function attachEdgeGround(term: Terminal, host: HTMLElement): () => void {
  let frame = 0;
  let shown: string | null = null;
  const measure = () => {
    frame = 0;
    const buffer = term.buffer.active;
    const cell = buffer.type === "alternate" ? buffer.getLine(buffer.viewportY)?.getCell(0) : undefined;
    const ground = cell ? cellGround(cell, term.options.theme ?? {}) : null;
    if (ground === shown) return;
    shown = ground;
    if (ground) host.style.setProperty("--edge-ground", ground);
    else host.style.removeProperty("--edge-ground");
  };
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(measure);
  };
  const rendered = term.onRender(schedule);
  const switched = term.buffer.onBufferChange(schedule);
  return () => {
    cancelAnimationFrame(frame);
    rendered.dispose();
    switched.dispose();
  };
}
