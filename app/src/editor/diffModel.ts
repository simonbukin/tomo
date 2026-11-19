export type DiffLine = { kind: "context" | "add" | "del"; text: string; line: number };

/** One hunk of a unified diff. `section` is the text git puts after the second `@@`, such as a function name. */
export interface Hunk {
  section: string;
  lines: DiffLine[];
}

const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@ ?(.*)$/;

const KIND: Record<string, DiffLine["kind"]> = { "+": "add", "-": "del", " ": "context" };

/**
 * The hunks of a unified diff of one file. Each line keeps the number it has in its own side: a removed line its old
 * number, an added or unchanged line its new one. The file header and "\ No newline" notes are dropped. A diff can
 * have tens of thousands of lines, so this walks once and builds each hunk in place.
 */
export function parseDiff(text: string): Hunk[] {
  const hunks: Hunk[] = [];
  let old = 0;
  let next = 0;
  for (const raw of text.split("\n")) {
    const head = HUNK.exec(raw);
    if (head) {
      hunks.push({ section: head[3].trim(), lines: [] });
      old = Number(head[1]);
      next = Number(head[2]);
      continue;
    }
    const kind = KIND[raw[0]];
    const hunk = hunks.at(-1);
    if (!hunk || !kind) continue;
    hunk.lines.push({ kind, text: raw.slice(1), line: kind === "del" ? old : next });
    if (kind !== "add") old += 1;
    if (kind !== "del") next += 1;
  }
  return hunks;
}

/** The hunk that J (`+1`) or K (`-1`) moves to from `current`. It stops at the first and the last hunk. */
export const moveHunk = (count: number, current: number, by: 1 | -1): number => (count === 0 ? 0 : Math.min(count - 1, Math.max(0, current + by)));
