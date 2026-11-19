import type { IDisposable, IMarker, Terminal } from "@xterm/xterm";
import { deadline, initialEcho, key, output, overlay, tick, type EchoState, type OverlayCell, type Screen } from "./predictiveEcho";

export type EchoLayer = { key: (data: string) => void; output: () => void; dispose: () => void };

/** `active` is read on every key and output, so a change of the setting or of the round trip applies at once. */
export type EchoSource = () => { on: boolean; rttMs: number | undefined };

/**
 * A row of the model is a buffer row plus `shift`. When the scrollback is full, xterm.js trims the top lines and a
 * buffer row then points at another line; the shift keeps the row of the epoch on its line.
 */
function readScreen(term: Terminal, shift: number): Screen {
  const buffer = term.buffer.active;
  const cols = term.cols;
  return {
    alt: buffer.type === "alternate",
    row: buffer.baseY + buffer.cursorY + shift,
    col: buffer.cursorX,
    cols,
    lineAt: (row) => {
      const line = buffer.getLine(row - shift);
      return Array.from({ length: cols }, (_, c) => line?.getCell(c)?.getChars() || " ");
    },
  };
}

function paintCell(el: HTMLElement, term: Terminal, cell: OverlayCell) {
  const theme = term.options.theme ?? {};
  const bg = theme.background ?? "#000000";
  const fg = theme.foreground ?? "#ffffff";
  el.textContent = cell.ch;
  Object.assign(el.style, {
    fontFamily: term.options.fontFamily ?? "monospace",
    fontSize: `${term.options.fontSize ?? 13}px`,
    lineHeight: el.style.height,
    whiteSpace: "pre",
    textAlign: "center",
    pointerEvents: "none",
    background: cell.cursor ? (theme.cursor ?? fg) : bg,
    color: cell.cursor ? (theme.cursorAccent ?? bg) : cell.guess ? `color-mix(in srgb, ${fg} 55%, ${bg})` : fg,
    textDecoration: cell.guess ? "underline dotted" : "none",
    textUnderlineOffset: "2px",
    boxShadow: cell.hidesCursor && !cell.cursor ? `0 0 0 1px ${bg}` : "none",
  });
}

/** Draws the guesses of the prediction model over an xterm.js terminal as decorations. It never writes to the terminal. */
export function attachEchoLayer(term: Terminal, source: EchoSource): EchoLayer {
  let state: EchoState = initialEcho;
  let drawn: IDisposable[] = [];
  let timer = 0;
  let anchor: { marker: IMarker; row: number } | null = null;

  const shift = () => (anchor ? anchor.row - anchor.marker.line : 0);
  const screenNow = () => readScreen(term, shift());

  const unanchor = () => {
    const old = anchor;
    anchor = null;
    old?.marker.dispose();
  };

  const anchorEpoch = (screen: Screen) => {
    const row = state.epoch?.row;
    if (row === undefined) return unanchor();
    if (anchor?.row === row) return;
    unanchor();
    const marker = term.registerMarker(row - screen.row);
    if (!marker) return reset();
    anchor = { marker, row };
    marker.onDispose(() => anchor?.marker === marker && reset());
  };

  const clear = () => {
    drawn.forEach((d) => d.dispose());
    drawn = [];
  };

  const draw = (screen: Screen) => {
    clear();
    const o = overlay(state, screen);
    if (!o) return;
    const marker = term.registerMarker(o.row - screen.row);
    if (!marker) return;
    drawn = [
      marker,
      ...o.cells.flatMap((cell) => {
        const deco = term.registerDecoration({ marker, x: cell.col, width: 1, layer: "top" });
        deco?.onRender((el) => paintCell(el, term, cell));
        return deco ? [deco] : [];
      }),
    ];
  };

  const settle = (next: EchoState, screen: Screen, rttMs: number | undefined, redraw = false) => {
    const changed = next !== state;
    state = next;
    if (changed) anchorEpoch(screen);
    if (changed || redraw) draw(screen);
    window.clearTimeout(timer);
    const due = deadline(state, rttMs);
    if (due !== null) timer = window.setTimeout(expire, Math.max(0, due - Date.now()));
  };

  const expire = () => {
    const { rttMs } = source();
    settle(tick(state, Date.now(), rttMs), screenNow(), rttMs);
  };

  const reset = () => settle(initialEcho, screenNow(), undefined);

  const resized = term.onResize(reset);

  return {
    key: (data) => {
      const { on, rttMs } = source();
      if (!on) return state === initialEcho ? undefined : reset();
      const screen = screenNow();
      settle(key(state, data, screen, Date.now()), screen, rttMs);
    },
    output: () => {
      if (state.epoch === null) return;
      const { rttMs } = source();
      const screen = screenNow();
      settle(output(state, screen), screen, rttMs, drawn.length > 0);
    },
    dispose: () => {
      window.clearTimeout(timer);
      resized.dispose();
      unanchor();
      clear();
    },
  };
}
