import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useStore } from "./store";
const TerminalPane = lazy(() => import("./TerminalPane").then((m) => ({ default: m.TerminalPane })));
import { EditorPane } from "./editor/EditorPane";
import { playCover } from "./glyphCoverPlay";
import { LayoutHidden } from "./layoutDrag";
import { keptTabs, stableOrder, type Candidate } from "./layoutKeep";
import { shownPane } from "./layoutModel";
import { focusTerminal } from "./terminals";
import type { Id, Tab } from "./types";

/**
 * The active tab and the tabs seen just before it, mounted on top of each other. Only the active one shows; a switch
 * to a kept tab draws nothing new. See layoutKeep.ts.
 */
const AGE_CHECK_MS = 60 * 1000;

export function LayoutStack({ active }: { active: Tab }) {
  const seen = useRef(new Map<string, number>());
  const order = useRef<string[]>([]);
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => tick((n) => n + 1), AGE_CHECK_MS);
    return () => window.clearInterval(timer);
  }, []);
  const tabsByWorktree = useStore((s) => s.tabs);
  const candidates = new Map(
    Object.values(tabsByWorktree)
      .flat()
      .map((t): [string, Candidate & { tab: Tab }] => [t.id, { id: t.id, tab: t, panes: 1 }]),
  );
  const now = Date.now();
  seen.current.set(active.id, now);
  [...seen.current.keys()].filter((id) => !candidates.has(id)).forEach((id) => seen.current.delete(id));
  const kept = keptTabs(seen.current, active.id, candidates, now);
  order.current = stableOrder(order.current, kept);
  return (
    <div className="layout-stack">
      {order.current.map((id) => {
        const t = id === active.id ? active : candidates.get(id)?.tab;
        return t ? <TabLayout key={id} tab={t} hidden={id !== active.id} /> : null;
      })}
    </div>
  );
}

/** One tab, one pane: the tab's pane fills the card. */
export function TabLayout({ tab, hidden = false }: { tab: Tab; hidden?: boolean }) {
  const paneId = shownPane(tab);
  const root = useRef<HTMLDivElement>(null);
  const shown = useRef(!hidden);
  useLayoutEffect(() => {
    if (hidden && root.current?.contains(document.activeElement)) (document.activeElement as HTMLElement | null)?.blur();
    if (!hidden && !shown.current && paneId) focusTerminal(paneId);
    shown.current = !hidden;
  }, [hidden]);
  return (
    <LayoutHidden.Provider value={hidden}>
      <div className="layout-root" ref={root} data-tab-id={tab.id} data-hidden={hidden || undefined} aria-hidden={hidden || undefined}>
        {paneId && <TabPane paneId={paneId} active={!hidden} />}
      </div>
    </LayoutHidden.Provider>
  );
}

function TabPane({ paneId, active }: { paneId: Id; active: boolean }) {
  const kind = useStore((s) => s.panes[paneId]?.kind);
  if (kind === "editor") return <EditorPane paneId={paneId} active={active} />;
  return (
    <Suspense fallback={<div className="pane-wrap" />}>
      <TerminalPane key={paneId} paneId={paneId} active={active} />
    </Suspense>
  );
}

/** The pane of a space whose first tab is still on its way: an empty card that opens with the aperture cover. */
export function PaneOpening() {
  const card = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = card.current;
    if (!el) return;
    const cover = playCover(el, { style: "aperture" });
    return cover.cancel;
  }, []);
  return (
    <div className="layout-stack">
      <div className="layout-root">
        <div className="pane-wrap">
          <div className="pane pane-opening" ref={card} role="status" aria-label="Opening the first tab" />
        </div>
      </div>
    </div>
  );
}
