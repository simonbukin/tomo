import { Check } from "lucide-react";
import { createElement, type ReactNode } from "react";
import type { MenuItem } from "./components/ui";
import type { Mark } from "./glyphs";
import type { AgentKind } from "./types";

/** What stands before the label: a space's tile, the glyph of a kind of hit, or a menu item's own icon. */
export type Lead =
  | { kind: "space"; id: string; name: string }
  | { kind: "command" }
  | { kind: "file" }
  | { kind: "terminal" }
  | { kind: "icon"; icon: ReactNode };

export interface PaletteEntry {
  /** Stable id. The recency list stores it. */
  key: string;
  label: string;
  /** Text that also matches the query: repo, branch, tags, group. It does not show. */
  hint?: string;
  /** Grey text after the label: a branch, the ask of a waiting agent, the space of a hit. */
  sub?: string;
  /** The sub text is code: a branch or a path. */
  subMono?: boolean;
  /** The label is code: a path or a terminal line. */
  mono?: boolean;
  /** A grey word in the right column, as in a menu: "keeps branch". */
  note?: string;
  shortcut?: string;
  lead?: Lead;
  /** The state glyph in the right column. */
  mark?: Mark;
  danger?: boolean;
  /** The entry belongs to the worktree on screen. */
  context?: boolean;
  run?: () => void;
  /** Present on an entry that opens a sub-list instead of running: a submenu, or a tag's spaces. */
  children?: () => PaletteEntry[];
  /** The action list behind the entry, which the Right arrow opens. */
  actions?: () => PaletteEntry[];
  /** A second line under the label: where a terminal line was printed. */
  where?: string;
  /** A search hit, or a space: when it last changed. */
  at?: number;
  /** An agent entry: its kind, so a look can show its mark. */
  agent?: AgentKind;
}

export const MATCH = { none: -1, fuzzy: 0, substring: 1, prefix: 2, exact: 3 } as const;

const WORD_SPLIT = /[\s·:/_\-.>]+/;

function fuzzyGaps(query: string, text: string): number {
  let at = 0;
  let gaps = 0;
  for (const ch of query) {
    const idx = text.indexOf(ch, at);
    if (idx < 0) return -1;
    gaps += idx - at;
    at = idx + 1;
  }
  return gaps;
}

export function matchText(query: string, text: string): { tier: number; gaps: number } {
  const q = query.trim().toLowerCase();
  const t = text.toLowerCase();
  if (!q) return { tier: MATCH.exact, gaps: 0 };
  if (t === q) return { tier: MATCH.exact, gaps: 0 };
  if (t.startsWith(q) || t.split(WORD_SPLIT).some((w) => w.startsWith(q))) return { tier: MATCH.prefix, gaps: 0 };
  if (t.includes(q)) return { tier: MATCH.substring, gaps: 0 };
  const gaps = fuzzyGaps(q.replace(/\s+/g, ""), t);
  return gaps < 0 ? { tier: MATCH.none, gaps: 0 } : { tier: MATCH.fuzzy, gaps };
}

function matchEntry(query: string, entry: PaletteEntry): { tier: number; gaps: number } {
  const label = matchText(query, entry.label);
  if (label.tier > MATCH.fuzzy || !entry.hint) return label;
  const hint = matchText(query, entry.hint);
  if (hint.tier === MATCH.none) return label;
  const capped = { tier: MATCH.fuzzy, gaps: hint.tier === MATCH.fuzzy ? hint.gaps : 0 };
  return label.tier === MATCH.none || capped.gaps < label.gaps ? capped : label;
}

interface Ranked {
  entry: PaletteEntry;
  order: number;
  recent: number;
  tier: number;
  gaps: number;
}

const byContext = (a: Ranked, b: Ranked) => Number(!!b.entry.context) - Number(!!a.entry.context);
const byMatch = (a: Ranked, b: Ranked) => b.tier - a.tier || a.gaps - b.gaps;
const byRecency = (a: Ranked, b: Ranked) => a.recent - b.recent;
const bySource = (a: Ranked, b: Ranked) => a.order - b.order;

/** With a query, the match leads and recency breaks ties. With none, there is nothing to match. */
const order = (typed: boolean): ((a: Ranked, b: Ranked) => number)[] =>
  typed ? [byContext, byMatch, byRecency, bySource] : [byContext, byRecency, bySource];

export function rankEntries(entries: PaletteEntry[], query: string, recent: string[]): PaletteEntry[] {
  const recency = (key: string) => {
    const idx = recent.indexOf(key);
    return idx < 0 ? recent.length : idx;
  };
  const rules = order(query.trim().length > 0);
  return entries
    .map((entry, at) => ({ entry, order: at, recent: recency(entry.key), ...matchEntry(query, entry) }))
    .filter((r) => r.tier > MATCH.none)
    .sort((a, b) => rules.reduce((decided, rule) => decided || rule(a, b), 0))
    .map((r) => r.entry);
}

const CHECK = createElement(Check, { className: "icon", "aria-hidden": true });

/**
 * Turns a menu into palette entries, item for item and in the same order, so the palette's action list and the
 * right-click menu are one list. A disabled item stays out: the palette has no way to show why it cannot run.
 */
export function menuEntries(items: MenuItem[], prefix: string): PaletteEntry[] {
  return items.flatMap((it): PaletteEntry[] => {
    if ("separator" in it || it.disabled) return [];
    const key = `${prefix}/${it.label}`;
    const icon = it.checked ? CHECK : it.icon;
    const base = { key, label: it.label, lead: icon ? ({ kind: "icon", icon } as const) : undefined, note: it.hint, danger: it.danger };
    if (it.submenu) {
      const sub = it.submenu;
      return [{ ...base, children: () => menuEntries(sub, key) }];
    }
    return it.run ? [{ ...base, shortcut: it.shortcut ?? it.accel?.toUpperCase(), run: it.run }] : [];
  });
}

export function remembered(recent: string[], key: string, limit = 12): string[] {
  return [key, ...recent.filter((k) => k !== key)].slice(0, limit);
}
