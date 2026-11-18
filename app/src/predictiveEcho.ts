import type { PredictiveEcho } from "./types";

/**
 * Predictive local echo, after mosh (docs/machines.md, "Predictive echo"). An epoch shows its guesses only after
 * the program echoed one of them, so a password prompt after Enter never shows a typed key.
 */

export const SLOW_RTT_MS = 60;
const MIN_PATIENCE_MS = 250;

/** The cursor row and the cells of a row, each cell one character, a blank cell " ". `row` counts from the top of the scrollback. */
export type Screen = {
  alt: boolean;
  row: number;
  col: number;
  cols: number;
  lineAt: (row: number) => readonly string[];
};

/** `reach` is the column after the last cell that the epoch typed or freed: the overlay never draws past it. */
type Guess = { at: number; col: number; end: number; reach: number; line: readonly string[] };

type Epoch = {
  id: number;
  row: number;
  /** The column of the first key of the epoch: a guess never edits to the left of it. */
  start: number;
  /** The column after the last typed cell. A right arrow never guesses past it. */
  end: number;
  /** False after Enter or another key with no guess: the epoch waits for its echoes and takes no more keys. */
  open: boolean;
  guesses: readonly Guess[];
};

export type EchoState = {
  epoch: Epoch | null;
  nextId: number;
  confirmed: number;
  muted: boolean;
};

export type OverlayCell = { col: number; ch: string; guess: boolean; cursor: boolean; hidesCursor: boolean };
export type Overlay = { row: number; cursor: number; cells: readonly OverlayCell[] };

export type Key = { kind: "char"; ch: string } | { kind: "back" } | { kind: "left" } | { kind: "right" } | { kind: "other"; enter: boolean };

export const initialEcho: EchoState = { epoch: null, nextId: 1, confirmed: 0, muted: false };

export const echoEnabled = (mode: PredictiveEcho, machine: string | null, rttMs: number | undefined): boolean =>
  machine !== null && (mode === "always" || (mode === "auto" && rttMs !== undefined && rttMs > SLOW_RTT_MS));

export const patience = (rttMs: number | undefined): number => Math.max(2 * (rttMs ?? 0), MIN_PATIENCE_MS);

const PRINTABLE = /^[\x20-\x7e -ɏ]$/;

export function classify(data: string): Key {
  if (PRINTABLE.test(data)) return { kind: "char", ch: data };
  if (data === "\x7f" || data === "\b") return { kind: "back" };
  if (data === "\x1b[D" || data === "\x1bOD") return { kind: "left" };
  if (data === "\x1b[C" || data === "\x1bOC") return { kind: "right" };
  return { kind: "other", enter: /[\r\n\x03]/.test(data) };
}

type Edit = Omit<Guess, "at">;

function edit(key: Key, base: Edit, start: number, cols: number): Edit | null {
  const { col, end, reach, line } = base;
  switch (key.kind) {
    case "char":
      return end < cols - 1
        ? { col: col + 1, end: end + 1, reach: Math.max(reach, end + 1), line: [...line.slice(0, col), key.ch, ...line.slice(col, end), ...line.slice(end + 1)] }
        : null;
    case "back":
      return col > start ? { col: col - 1, end: end - 1, reach, line: [...line.slice(0, col - 1), ...line.slice(col, end), " ", ...line.slice(end)] } : null;
    case "left":
      return col > start ? { ...base, col: col - 1 } : null;
    case "right":
      return col < end ? { ...base, col: col + 1 } : null;
    case "other":
      return null;
  }
}

const cleared = (state: EchoState): EchoState => (state.epoch ? { ...state, epoch: null } : state);

const closed = (state: EchoState, enter: boolean): EchoState => ({
  ...state,
  epoch: state.epoch && state.epoch.guesses.length > 0 ? { ...state.epoch, open: false } : null,
  muted: enter ? false : state.muted,
});

function openEpoch(state: EchoState, screen: Screen): { state: EchoState; epoch: Epoch } {
  const current = state.epoch;
  if (current && (current.guesses.length > 0 || current.row === screen.row)) return { state, epoch: current };
  const rebased = { row: screen.row, start: screen.col, end: screen.col, open: true, guesses: [] };
  return { state: { ...state, nextId: state.nextId + 1 }, epoch: { id: state.nextId, ...rebased } };
}

/** A key that goes to the program. The data goes on unchanged; this only changes what the overlay guesses. */
export function key(state: EchoState, data: string, screen: Screen, now: number): EchoState {
  if (screen.alt) return cleared(state);
  const k = classify(data);
  if (k.kind === "other") return closed(state, k.enter);
  if (state.muted || (state.epoch && !state.epoch.open)) return state;
  const { state: next, epoch } = openEpoch(state, screen);
  const last = epoch.guesses.at(-1);
  const end = Math.max(epoch.end, screen.col);
  const base = last ?? { col: screen.col, end, reach: end, line: screen.lineAt(epoch.row) };
  const guess = edit(k, base, epoch.start, screen.cols);
  if (!guess) return closed(next, false);
  return { ...next, epoch: { ...epoch, end: guess.end, guesses: [...epoch.guesses, { ...guess, at: now }] } };
}

function echoed(guess: Guess, epoch: Epoch, screen: Screen, newest: boolean): boolean {
  const real = screen.lineAt(epoch.row);
  const text = guess.line.slice(epoch.start, guess.end).every((ch, i) => real[epoch.start + i] === ch);
  const cursor = screen.row === epoch.row ? screen.col === guess.col : newest && !epoch.open && screen.row > epoch.row;
  return text && cursor;
}

/** Output from the program was drawn. A guess that the screen now shows is confirmed, with every guess before it. */
export function output(state: EchoState, screen: Screen): EchoState {
  const epoch = state.epoch;
  if (!epoch) return state;
  if (screen.alt) return cleared(state);
  if (epoch.guesses.length === 0) return epoch.open ? state : cleared(state);
  const newest = epoch.guesses.length - 1;
  const hit = epoch.guesses.reduce((found, g, i) => (echoed(g, epoch, screen, i === newest) ? i : found), -1);
  if (hit >= 0) {
    const rest = epoch.guesses.slice(hit + 1);
    const confirmed = Math.max(state.confirmed, epoch.id);
    return { ...state, confirmed, epoch: rest.length > 0 || epoch.open ? { ...epoch, guesses: rest } : null };
  }
  const head = epoch.guesses[0];
  const wrong = screen.row !== epoch.row || screen.col === head.col;
  return wrong ? cleared(state) : state;
}

/** A guess older than the patience got no echo: the program does not echo, so stop until the next Enter. */
export function tick(state: EchoState, now: number, rttMs: number | undefined): EchoState {
  const head = state.epoch?.guesses[0];
  return head && now - head.at >= patience(rttMs) ? { ...state, epoch: null, muted: true } : state;
}

export function deadline(state: EchoState, rttMs: number | undefined): number | null {
  const head = state.epoch?.guesses[0];
  return head ? head.at + patience(rttMs) : null;
}

/**
 * The cells to draw over the terminal: each guessed cell up to `reach` that differs from the screen, the cell under the real
 * cursor (to hide it), and the cell of the guessed cursor. Null while the epoch is tentative or has no guess.
 */
export function overlay(state: EchoState, screen: Screen): Overlay | null {
  const epoch = state.epoch;
  const last = epoch?.guesses.at(-1);
  if (!epoch || !last || epoch.id > state.confirmed || screen.alt) return null;
  const real = screen.lineAt(epoch.row);
  const changed = last.line.flatMap((ch, col) => (col >= epoch.start && col < last.reach && ch !== real[col] ? [col] : []));
  const realCursor = screen.row === epoch.row ? [screen.col] : [];
  const cols = [...new Set([...changed, ...realCursor, last.col])].filter((c) => c < screen.cols).sort((a, b) => a - b);
  const cells = cols.map((col) => ({ col, ch: last.line[col] ?? " ", guess: changed.includes(col), cursor: col === last.col, hidesCursor: realCursor.includes(col) }));
  return { row: epoch.row, cursor: last.col, cells };
}
