import { ArrowUpRight, Terminal } from "lucide-react";
import { StateMark } from "./StateMark";

/**
 * What the fixed slot at the right of a top bar button says: it opens outside Tomo, it runs in a tab, or the state
 * of the tab it runs in.
 */
export type SlotKind = "outside" | "tab" | "running" | "starting" | "failed";

const STATE_MARK = { running: "done", starting: "working", failed: "failed" } as const;

/** The one 11px slot at the right of every top bar button, so a button keeps its width when its state changes. The button's tooltip says it in words. */
export function ActionSlot({ kind }: { kind: SlotKind }) {
  return (
    <span className="action-slot" data-slot={kind} aria-hidden>
      {kind === "outside" ? <ArrowUpRight className="icon" /> : kind === "tab" ? <Terminal className="icon" /> : <StateMark mark={STATE_MARK[kind]} hidden />}
    </span>
  );
}
