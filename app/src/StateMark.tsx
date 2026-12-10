import type { ReactNode } from "react";
import { useLayoutEffect, useRef } from "react";
import { cx } from "./components/ui";
import { agentMark, agentTitle, markTitle, type Mark } from "./glyphs";
import { worktreeLead } from "./homeQuery";
import { queryContext, useStore } from "./store";
import { useResolvedTheme } from "./theme";
import { opacities, seedField, twinkleLoop } from "./twinkle";
import type { AgentPresence, Worktree } from "./types";
import { cellsPath, cellX, cellY, LIT } from "./stateMarkCells";

const ALL = LIT.done;
const LOOP_SECONDS = 12;
const LOOP_FPS = 30;

const holdsStill = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

/**
 * An animated part of a mark sits in an SVG of its own, laid over the mark. WebKit composites an animation of the
 * opacity or transform of an outer `<svg>` element, but repaints the whole drawing on every frame when the animation
 * is on a shape inside it.
 */
const Layer = ({ viewBox, className, children }: { viewBox: string; className?: string; children: ReactNode }) => (
  <svg viewBox={viewBox} className={cx("layer", className)} aria-hidden>
    {children}
  </svg>
);

function Twinkle() {
  const group = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const layers = [...group.current!.children] as SVGSVGElement[];
    if (holdsStill() || !layers[0]?.animate) {
      opacities(seedField(Math.random)).forEach((o, c) => layers[c].style.setProperty("opacity", o.toFixed(3)));
      return;
    }
    const tracks = twinkleLoop(Math.random, LOOP_SECONDS, LOOP_FPS);
    const running = layers.map((layer, c) => layer.animate(tracks[c].map((opacity) => ({ opacity })), { duration: LOOP_SECONDS * 1000, iterations: Infinity }));
    return () => running.forEach((a) => a.cancel());
  }, []);
  return (
    <span ref={group} className="mark-layers">
      {ALL.map((c) => (
        <Layer key={c} viewBox="0 0 9 9">
          <rect className="tw" x={cellX(c)} y={cellY(c)} width={3} height={3} />
        </Layer>
      ))}
    </span>
  );
}

function Cells({ mark }: { mark: Mark }) {
  if (mark === null || mark === "working" || mark === "archiving") return null;
  const lit = LIT[mark];
  const off = ALL.filter((c) => !lit.includes(c));
  return (
    <>
      {off.length > 0 && <path className="off" d={cellsPath(off)} />}
      {mark !== "needs" && <path className="lit" d={cellsPath(lit)} />}
    </>
  );
}

function CellLayers({ mark }: { mark: Mark }) {
  if (mark === "working" || mark === "archiving") return <Twinkle />;
  if (mark === "needs")
    return (
      <Layer viewBox="0 0 9 9" className="beat">
        <path className="lit" d={cellsPath(LIT.needs)} />
      </Layer>
    );
  return null;
}

const RING: readonly (readonly [number, number])[] = [[8, 2.6], [11.8, 4.2], [13.4, 8], [11.8, 11.8], [8, 13.4], [4.2, 11.8], [2.6, 8], [4.2, 4.2]];

/** Eight dots on a ring, each glowing on its own clock: an agent at work, or, in blue, a line coming back. */
const Firefly = () => (
  <span className="mark-layers ff">
    {RING.map(([x, y], i) => (
      <Layer key={i} viewBox="0 0 16 16">
        <circle cx={x} cy={y} r={1.6} />
      </Layer>
    ))}
  </span>
);

const ZZZ = "M2 10.3h2.3l-2.3 3h2.3M6.3 6h3l-3 3.7h3M10.7 1.3h3.6l-3.6 4.7h3.6";

const moves = (mark: Mark, waking?: boolean) => waking || mark === "working" || mark === "archiving";

/** The round glyph of the herdr look: one drawing per state, the same in rows, tabs, Home and the palette. */
function Glyph({ mark, waking }: { mark: Mark; waking?: boolean }) {
  if (moves(mark, waking)) return null;
  switch (mark) {
    case null:
      return null;
    case "needs":
      return <circle className="core" cx={8} cy={8} r={3.6} />;
    case "idle":
    case "complete":
      return <circle className="hollow" cx={8} cy={8} r={3.6} />;
    case "unknown":
      return <circle className="hollow dotted" cx={8} cy={8} r={3.6} />;
    case "sleeping":
    case "sleeping-done":
      return <path className="zzz" d={ZZZ} />;
    default:
      return <circle className="core" cx={8} cy={8} r={3.8} />;
  }
}

function GlyphLayers({ mark, waking }: { mark: Mark; waking?: boolean }) {
  if (moves(mark, waking)) return <Firefly />;
  if (mark === "needs")
    return (
      <Layer viewBox="0 0 16 16" className="ping">
        <circle cx={8} cy={8} r={6.4} />
      </Layer>
    );
  return null;
}

/**
 * The one live mark: a 3×3 grid in a 9px SVG. Color says what, motion says busy, and the pattern tells the still
 * states apart (see `.mark` in base.css). The lit cells are one path, so neighbours join with no seam at any zoom.
 * `small` is the 6px size of a subagent line. The span holds the tooltip, so the text of a line stays the text.
 */
export function StateMark({ mark, title, small, className, hidden, waking }: { mark: Mark; title?: string; small?: boolean; className?: string; hidden?: boolean; waking?: boolean }) {
  const round = useResolvedTheme().look === "herdr";
  return (
    <span className={cx("state mark", small && "state-small", round && "glyph", className)} data-mark={waking ? "waking" : (mark ?? "none")} title={markTitle(mark, title)} aria-hidden={hidden || undefined}>
      {round ? (
        <>
          <svg viewBox="0 0 16 16" aria-hidden>
            <Glyph mark={mark} waking={waking} />
          </svg>
          <GlyphLayers mark={mark} waking={waking} />
        </>
      ) : (
        <>
          <svg viewBox="0 0 9 9" aria-hidden>
            <Cells mark={mark} />
          </svg>
          <CellLayers mark={mark} />
        </>
      )}
    </span>
  );
}

export function AgentMark({ agent, small, className }: { agent: AgentPresence | null; small?: boolean; className?: string }) {
  return <StateMark mark={agent && agentMark(agent)} title={agent ? agentTitle(agent) : undefined} small={small} className={className} waking={agent?.sleep === "waking"} />;
}

/** The mark of a worktree: the mark of its most urgent agent, or the archive in progress. */
export function WorktreeMark({ w, className }: { w: Worktree; className?: string }) {
  const lead = useStore((s) => worktreeLead(w, queryContext(s)));
  return w.archiving ? <StateMark mark="archiving" className={className} /> : <AgentMark agent={lead} className={className} />;
}
