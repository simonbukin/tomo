import { describe, expect, it } from "vitest";
import { classify, deadline, echoEnabled, initialEcho, key, output, overlay, patience, tick, type EchoState, type Screen } from "./predictiveEcho";

const COLS = 20;

type Fake = { rows: string[][]; row: number; col: number; alt: boolean };

const fake = (prompt = "$ "): Fake => ({ rows: [[...prompt.padEnd(COLS, " ")]], row: 0, col: prompt.length, alt: false });

const screenOf = (f: Fake): Screen => ({
  alt: f.alt,
  row: f.row,
  col: f.col,
  cols: COLS,
  lineAt: (row) => f.rows[row] ?? Array(COLS).fill(" "),
});

/** A tiny terminal: printable bytes, BS, CR LF, and the CSI sequences that a shell uses to echo a line edit. */
function echo(f: Fake, bytes: string): Fake {
  const rows = f.rows.map((r) => [...r]);
  let { row, col } = f;
  const line = () => (rows[row] ??= Array(COLS).fill(" "));
  for (let i = 0; i < bytes.length; i++) {
    const ch = bytes[i];
    const csi = /^\x1b\[(\d*)([A-Za-z@])/.exec(bytes.slice(i));
    if (csi) {
      const n = Number(csi[1] || 1);
      if (csi[2] === "D") col = Math.max(0, col - n);
      if (csi[2] === "C") col = Math.min(COLS - 1, col + n);
      if (csi[2] === "K") line().fill(" ", col);
      if (csi[2] === "P") line().splice(col, n), line().push(...Array(n).fill(" "));
      i += csi[0].length - 1;
    } else if (ch === "\b") col = Math.max(0, col - 1);
    else if (ch === "\r") col = 0;
    else if (ch === "\n") row += 1;
    else {
      line()[col] = ch;
      col += 1;
    }
  }
  return { ...f, rows, row, col };
}

const text = (state: EchoState, f: Fake) => {
  const o = overlay(state, screenOf(f));
  if (!o) return null;
  const real = [...screenOf(f).lineAt(o.row)];
  o.cells.filter((c) => c.guess).forEach((c) => (real[c.col] = c.ch));
  return { line: real.join("").trimEnd(), cursor: o.cursor };
};

/** Types keys at the given times on a fake screen; returns the state and screen. */
const typed = (keys: string[], f: Fake, start: EchoState = initialEcho, t0 = 0) =>
  keys.reduce((s, k, i) => key(s, k, screenOf(f), t0 + i * 10), start);

/** One confirmed epoch: "e" typed and echoed, so the next keys show. */
function warm(prompt = "$ ") {
  const f0 = fake(prompt);
  const s0 = typed(["e"], f0);
  const f1 = echo(f0, "e");
  return { state: output(s0, screenOf(f1)), screen: f1 };
}

describe("classify", () => {
  it("knows printable keys, backspace, the left and right arrows, and the rest", () => {
    expect(classify("a")).toEqual({ kind: "char", ch: "a" });
    expect(classify("é")).toEqual({ kind: "char", ch: "é" });
    expect(classify("\x7f")).toEqual({ kind: "back" });
    expect(classify("\x1b[D")).toEqual({ kind: "left" });
    expect(classify("\x1bOC")).toEqual({ kind: "right" });
    expect(classify("\r")).toEqual({ kind: "other", enter: true });
    expect(classify("\x03")).toEqual({ kind: "other", enter: true });
    expect(classify("\x1b[A")).toEqual({ kind: "other", enter: false });
    expect(classify("pasted text")).toEqual({ kind: "other", enter: false });
    expect(classify("\x1b[200~x\x1b[201~")).toEqual({ kind: "other", enter: false });
    expect(classify("漢")).toEqual({ kind: "other", enter: false });
  });
});

describe("echoEnabled", () => {
  it("predicts only for a remote pane, and in auto only above the threshold", () => {
    expect(echoEnabled("auto", null, 500)).toBe(false);
    expect(echoEnabled("auto", "studio", 40)).toBe(false);
    expect(echoEnabled("auto", "studio", undefined)).toBe(false);
    expect(echoEnabled("auto", "studio", 61)).toBe(true);
    expect(echoEnabled("always", "studio", undefined)).toBe(true);
    expect(echoEnabled("off", "studio", 500)).toBe(false);
  });
});

describe("predictive echo", () => {
  it("keeps the first epoch tentative until the program echoes a key", () => {
    const f = fake();
    const s = typed(["l", "s"], f);
    expect(text(s, f)).toBeNull();
    const after = echo(f, "l");
    const confirmed = output(s, screenOf(after));
    expect(text(confirmed, after)).toEqual({ line: "$ ls", cursor: 4 });
  });

  it("shows a key at once in a confirmed epoch, underlined, and the echo removes the overlay", () => {
    const { state, screen } = warm();
    const s = typed(["c", "h"], screen, state, 100);
    const o = overlay(s, screenOf(screen));
    expect(text(s, screen)).toEqual({ line: "$ ech", cursor: 5 });
    expect(o?.cells.filter((c) => c.guess).map((c) => c.ch)).toEqual(["c", "h"]);
    expect(o?.cells.find((c) => c.col === 3)).toMatchObject({ guess: true, cursor: false });
    expect(o?.cells.find((c) => c.col === 5)).toMatchObject({ ch: " ", guess: false, cursor: true });
    const half = echo(screen, "c");
    const s1 = output(s, screenOf(half));
    expect(s1.epoch?.guesses).toHaveLength(1);
    expect(text(s1, half)).toEqual({ line: "$ ech", cursor: 5 });
    const full = echo(half, "h");
    const s2 = output(s1, screenOf(full));
    expect(s2.epoch?.guesses).toHaveLength(0);
    expect(overlay(s2, screenOf(full))).toBeNull();
  });

  it("confirms every guess at once when the echoes come in one chunk", () => {
    const { state, screen } = warm();
    const s = typed(["c", "h", "o"], screen, state);
    const after = echo(screen, "cho");
    expect(output(s, screenOf(after)).epoch?.guesses).toEqual([]);
  });

  it("drops the guesses on a wrong echo and keeps the next epoch tentative", () => {
    const { state, screen } = warm();
    const s = typed(["x"], screen, state);
    const wrong = echo(screen, "X");
    const s1 = output(s, screenOf(wrong));
    expect(s1.epoch).toBeNull();
    expect(s1.muted).toBe(false);
    expect(overlay(s1, screenOf(wrong))).toBeNull();
    const s2 = key(s1, "y", screenOf(wrong), 50);
    expect(overlay(s2, screenOf(wrong))).toBeNull();
  });

  it("drops the guesses when output moves the cursor to another row", () => {
    const { state, screen } = warm();
    const s = typed(["x"], screen, state);
    const moved = echo(screen, "\r\nbackground job done\r\n");
    expect(output(s, screenOf(moved)).epoch).toBeNull();
  });

  it("mutes a pane whose program does not echo, until the next Enter", () => {
    const { state, screen } = warm("Password: ");
    const s = typed(["s", "e", "c"], screen, state, 1000);
    const rtt = 150;
    expect(deadline(s, rtt)).toBe(1000 + patience(rtt));
    expect(tick(s, 1000 + 299, rtt)).toBe(s);
    const muted = tick(s, 1000 + 300, rtt);
    expect(muted.muted).toBe(true);
    expect(muted.epoch).toBeNull();
    expect(overlay(muted, screenOf(screen))).toBeNull();
    const still = key(muted, "r", screenOf(screen), 1400);
    expect(still).toBe(muted);
    const enter = key(muted, "\r", screenOf(screen), 1500);
    expect(enter.muted).toBe(false);
  });

  it("never shows a password typed after Enter, because the new epoch is tentative", () => {
    const { state, screen } = warm("$ sudo x");
    const afterEnter = key(state, "\r", screenOf(screen), 100);
    const prompt = echo(screen, "\r\nPassword: ");
    const s = typed(["h", "u", "n", "t", "e", "r"], prompt, afterEnter, 200);
    expect(overlay(s, screenOf(prompt))).toBeNull();
    expect(tick(s, 200 + patience(150), 150).muted).toBe(true);
  });

  it("guesses a backspace as a blank cell and the cursor one cell left", () => {
    const { state, screen } = warm();
    const s = typed(["c", "h", "\x7f"], screen, state);
    expect(text(s, screen)).toEqual({ line: "$ ec", cursor: 4 });
    const after = echo(screen, "ch\b \b");
    expect(output(s, screenOf(after)).epoch?.guesses).toEqual([]);
  });

  it("does not guess a backspace past the start of the epoch", () => {
    const { state, screen } = warm();
    const s = typed(["\x7f", "\x7f"], screen, state);
    expect(s.epoch?.guesses).toHaveLength(1);
    expect(s.epoch?.open).toBe(false);
    expect(text(s, screen)).toEqual({ line: "$", cursor: 2 });
  });

  it("moves the guessed cursor with the left and right arrows, and inserts in the middle", () => {
    const { state, screen } = warm();
    const s = typed(["c", "o", "\x1b[D", "h"], screen, state);
    expect(text(s, screen)).toEqual({ line: "$ echo", cursor: 5 });
    const s2 = key(s, "\x1b[C", screenOf(screen), 100);
    expect(text(s2, screen)).toEqual({ line: "$ echo", cursor: 6 });
    const s3 = key(s2, "\x1b[C", screenOf(screen), 110);
    expect(s3.epoch?.open).toBe(false);
    const after = echo(screen, "co\bho\b");
    expect(output(s2, screenOf(echo(after, "\x1b[C"))).epoch?.guesses).toEqual([]);
  });

  it("ends the epoch on Enter but keeps its guesses until their echo comes", () => {
    const { state, screen } = warm();
    const s = typed(["c", "h", "o", "\r"], screen, state);
    expect(s.epoch?.open).toBe(false);
    expect(text(s, screen)).toEqual({ line: "$ echo", cursor: 6 });
    expect(key(s, "x", screenOf(screen), 100)).toBe(s);
    const after = echo(screen, "cho\r\n");
    const done = output(s, screenOf(after));
    expect(done.epoch).toBeNull();
    const next = key(done, "l", screenOf(after), 200);
    expect(next.epoch?.id).toBeGreaterThan(done.confirmed);
    expect(overlay(next, screenOf(after))).toBeNull();
  });

  it("ends the epoch on a control key, a paste, and an up arrow", () => {
    for (const k of ["\x01", "pasted", "\x1b[A", "\t"]) {
      const { state, screen } = warm();
      const s = typed(["c", k], screen, state);
      expect(s.epoch?.open).toBe(false);
      expect(s.muted).toBe(false);
    }
  });

  it("does nothing on the alternate screen and clears when the program enters it", () => {
    const { state, screen } = warm();
    const alt = { ...screen, alt: true };
    expect(key(state, "x", screenOf(alt), 0).epoch).toBeNull();
    const s = typed(["x"], screen, state);
    const cleared = output(s, screenOf(alt));
    expect(cleared.epoch).toBeNull();
    expect(overlay(s, screenOf(alt))).toBeNull();
  });

  it("does not guess into the last column, where the line would wrap", () => {
    const { state, screen } = warm("$ ".padEnd(COLS - 2, "x"));
    const s = typed(["a", "b"], screen, state);
    expect(s.epoch).toBeNull();
    expect(overlay(s, screenOf(screen))).toBeNull();
  });

  it("only covers cells from the start of the epoch, so a redrawn prompt is never hidden", () => {
    const { state, screen } = warm();
    const s = typed(["c"], screen, state);
    const redrawn = { ...screen, rows: [[..."% e".padEnd(COLS, " ")]] };
    const o = overlay(s, screenOf(redrawn));
    expect(o?.cells.every((c) => c.col >= 3)).toBe(true);
  });

  it("keeps a new row tentative after the program echoed every key of the row before, with no Enter", () => {
    const f0 = fake("Continue? ");
    const s0 = typed(["y"], f0);
    const f1 = echo(f0, "y");
    const s1 = output(s0, screenOf(f1));
    const prompt = echo(f1, "\r\nPassword: ");
    const s2 = output(s1, screenOf(prompt));
    const s3 = typed(["h", "u"], prompt, s2, 100);
    expect(overlay(s3, screenOf(prompt))).toBeNull();
    expect(s3.epoch?.id).toBeGreaterThan(s3.confirmed);
  });

  it("keeps the confirmed epoch when the next key is on the same row", () => {
    const { state, screen } = warm();
    const s = typed(["c"], screen, state);
    expect(s.epoch?.id).toBe(state.epoch?.id);
    expect(text(s, screen)).toEqual({ line: "$ ec", cursor: 4 });
  });

  it("does not touch the cells right of the typed text, such as a right prompt", () => {
    const warmed = warm();
    const screen = { ...warmed.screen, rows: [[..."$ e".padEnd(COLS - 2, " "), "r", "p"]] };
    const s = typed(["c", "h", "\x1b[D", "\x1b[D", "x", "\x7f"], screen, warmed.state);
    const o = overlay(s, screenOf(screen));
    expect(o?.cells.map((c) => c.col)).toEqual([3, 4]);
    expect(text(s, screen)).toEqual({ line: "$ ech".padEnd(COLS - 2, " ") + "rp", cursor: 3 });
  });

  it("does not blank a completion that comes after the typed text with its echo", () => {
    const { state, screen } = warm();
    const s = typed(["c", "\t"], screen, state);
    const completed = echo(screen, "cho ");
    const o = overlay(s, screenOf(completed));
    expect(o?.cells.filter((c) => c.guess)).toEqual([]);
  });

  it("blanks the cell that a backspace frees, after its key was echoed", () => {
    const { state, screen } = warm();
    const s1 = output(typed(["c"], screen, state), screenOf(echo(screen, "c")));
    const f = echo(screen, "c");
    const s2 = key(s1, "\x7f", screenOf(f), 50);
    expect(text(s2, f)).toEqual({ line: "$ e", cursor: 3 });
  });

  it("never changes the data: a key returns a new state and leaves the old one as it was", () => {
    const { state, screen } = warm();
    const before = JSON.stringify(state);
    key(state, "c", screenOf(screen), 0);
    expect(JSON.stringify(state)).toBe(before);
  });
});
