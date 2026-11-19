import { tabLabel } from "./spaces";
import { z } from "zod";
import { horizontalListSortingStrategy, SortableContext } from "@dnd-kit/sortable";
import { ChevronLeft, ChevronRight, Globe, Plus, Terminal, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { GlyphText } from "./GlyphText";
import { rpc, rpcParsed } from "./api";
import { activateTab, closeTab, newTabIn, renameTab, spawnAgent } from "./actions";
import { appLines } from "./addons";
import { lastNewTabPick, NEW_TAB_AGENTS, NEW_TAB_TERMINAL, pickForKey, type NewTabChoice, type NewTabPick } from "./agentRoster";
import { Button, cx, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, IconButton, PreviewCard, PreviewCardContent, PreviewCardTrigger, Tooltip } from "./components/ui";
import { LayoutDnd } from "./LayoutDnd";
import { useTabSortable } from "./layoutDrag";
import { openMenu } from "./contextMenu";
import { tabMenu } from "./menus";
import { ProcessIcon } from "./ProcessIcon";
import { useGlide } from "./glide";
import { useShortcuts } from "./shortcuts";
import { mostUrgent } from "./homeQuery";
import { StateMark } from "./StateMark";
import { HOOK_SOURCE, hookStatus } from "./glyphs";
import { useAnyDirty } from "./editor/sessions";
import { VIEW_ICONS } from "./editor/viewIcons";
import { fileView } from "./editor/fileView";
import { scrollEdges, scrollStep, tabMark, type Edges, type TabFacts, type TabMark } from "./tabModel";
import { failQuietly, paneIds, setUi, useStore, type State } from "./store";
import type { AgentPresence, Id, Pane, Tab } from "./types";

const TAIL_LINES = 8;
const FLYOUT_DELAY_MS = 150;
const EDGE_FADE_PX = 32;

function leadPane(tab: Tab, panes: Record<Id, Pane>): Pane | undefined {
  const ids = paneIds(tab.layout);
  const agent = ids.map((id) => panes[id]).find((p) => p?.agent && p.agent.state !== "exited");
  return agent ?? panes[tab.active_pane_id ?? ids[0] ?? ""];
}

/** The most urgent live agent of a tab, whose state the tab shows. */
function tabAgent(tab: Tab, agents: Record<Id, AgentPresence>): AgentPresence | null {
  return mostUrgent(paneIds(tab.layout).flatMap((id) => (agents[id] && agents[id].state !== "exited" ? [agents[id]] : [])));
}

/** The pane of a tab that a pane-mode hook started. */
function hookPane(tab: Tab, panes: Record<Id, Pane>): Pane | undefined {
  return paneIds(tab.layout)
    .map((id) => panes[id])
    .find((p) => p?.source?.kind === HOOK_SOURCE);
}

function crashedAt(s: State, paneId: Id): number | null {
  return s.attention.find((a) => a.pane_id === paneId && a.kind === "crash" && a.resolved_at_ms == null)?.created_at_ms ?? null;
}

/** What the end of a tab can say, read from the store. */
function tabFacts(t: Tab, s: State): Omit<TabFacts, "dirty"> {
  const ids = paneIds(t.layout);
  const lead = leadPane(t, s.panes);
  const hook = hookPane(t, s.panes);
  const hookState = hook ? hookStatus(hook) : null;
  const leadFailed = lead && !lead.agent && !lead.live && lead.exit_code !== null && lead.exit_code !== 0 ? { code: lead.exit_code, atMs: crashedAt(s, lead.id) } : null;
  const hookFailed = hook && hookState === "failed" ? { code: hook.hook_exit_code ?? hook.exit_code, atMs: crashedAt(s, hook.id) } : null;
  const port = appLines(s, t.worktree_id).find((l) => !l.bad && l.paneId && ids.includes(l.paneId) && /^:\d+$/.test(l.detail))?.detail ?? null;
  return { agent: tabAgent(t, s.agents), exited: hookFailed ?? leadFailed, hookRunning: hookState === "working", port };
}

type Editing = { id: Id; value: string } | null;

/** The tabs of a space with the new tab button pinned to their end. It sits in the space's head row. */
export function TabBar({ worktreeId }: { worktreeId: Id }) {
  return (
    <LayoutDnd>
      <TabStrip worktreeId={worktreeId} />
    </LayoutDnd>
  );
}

function TabStrip({ worktreeId }: { worktreeId: Id }) {
  const tabs = useStore((s) => s.tabs[worktreeId]) ?? [];
  const [editing, setEditing] = useState<Editing>(null);
  const track = useGlide<HTMLDivElement>(".tab-active");
  const known = useRef<{ worktreeId: Id; ids: Set<Id> } | null>(null);
  if (known.current?.worktreeId !== worktreeId) known.current = { worktreeId, ids: new Set(tabs.map((t) => t.id)) };
  const arrived = (id: Id) => !known.current?.ids.has(id);
  useEffect(() => tabs.forEach((t) => known.current?.ids.add(t.id)));

  const commit = () => {
    if (editing && editing.value.trim()) rpc("tab_rename", { tab_id: editing.id, title: editing.value.trim() }).catch(failQuietly("tab_rename"));
    setEditing(null);
  };

  const pinned = tabs.filter((t) => t.pinned);
  const rest = tabs.filter((t) => !t.pinned);
  const item = (t: Tab) => <TabItem key={t.id} tab={t} arrived={arrived(t.id)} closable={tabs.length > 1} editing={editing} setEditing={setEditing} commit={commit} />;
  const activeId = tabs.find((t) => t.is_active)?.id;

  return (
    <div className="tab-strip">
      <TabScroller activeId={activeId} count={tabs.length}>
        <div className="tabbar" role="tablist" aria-label="Tabs" ref={track}>
          <span className="glide" aria-hidden />
          <SortableContext items={tabs.map((t) => t.id)} strategy={horizontalListSortingStrategy}>
            {pinned.map(item)}
            {pinned.length > 0 && rest.length > 0 && <span className="tab-pin-rule" aria-hidden />}
            {rest.map(item)}
          </SortableContext>
        </div>
      </TabScroller>
      <NewTabButton worktreeId={worktreeId} />
    </div>
  );
}

/** The sideways scroll of the tabs: a fade on an edge that hides tabs, an arrow in that fade on hover. */
function TabScroller({ activeId, count, children }: { activeId: Id | undefined; count: number; children: ReactNode }) {
  const view = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState<Edges>({ start: false, end: false });
  const measure = () => {
    const el = view.current;
    if (!el) return;
    const next = scrollEdges(el.scrollLeft, el.clientWidth, el.scrollWidth);
    setEdges((was) => (was.start === next.start && was.end === next.end ? was : next));
  };
  useLayoutEffect(() => {
    const el = view.current;
    if (!el) return;
    measure();
    const resizes = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    resizes?.observe(el);
    if (el.firstElementChild) resizes?.observe(el.firstElementChild);
    return () => resizes?.disconnect();
  }, [count]);
  useEffect(() => {
    view.current?.querySelector(".tab-active")?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [activeId]);
  const step = (side: "start" | "end") => {
    const el = view.current;
    if (!el) return;
    const spans = [...el.querySelectorAll<HTMLElement>(".tab")].map((t) => ({ left: t.offsetLeft, width: t.offsetWidth }));
    el.scrollTo({ left: scrollStep(spans, el.scrollLeft, el.clientWidth, side, EDGE_FADE_PX), behavior: "smooth" });
  };
  const wheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (e.deltaX !== 0 || e.deltaY === 0 || !view.current) return;
    view.current.scrollLeft += e.deltaY;
  };
  return (
    <div className="tab-view" data-fade-start={edges.start || undefined} data-fade-end={edges.end || undefined}>
      <div className="tab-scroll" ref={view} onScroll={measure} onWheel={wheel}>
        {children}
      </div>
      {edges.start && (
        <IconButton label="Scroll tabs left" className="tab-edge tab-edge-start" tabIndex={-1} onClick={() => step("start")}>
          <ChevronLeft className="icon" />
        </IconButton>
      )}
      {edges.end && (
        <IconButton label="Scroll tabs right" className="tab-edge tab-edge-end" tabIndex={-1} onClick={() => step("end")}>
          <ChevronRight className="icon" />
        </IconButton>
      )}
    </div>
  );
}

function TabIcon({ lead, agent }: { lead: Pane | undefined; agent: AgentPresence | null }) {
  if (lead?.kind === "editor") {
    const Icon = VIEW_ICONS[fileView(lead.editor?.path ?? "")];
    return <Icon className="icon tab-icon" aria-label="File" />;
  }
  if (lead?.kind === "browser") return <Globe className="icon tab-icon" aria-label="Web page" />;
  const kind = agent?.kind ?? lead?.agent?.kind;
  if (kind) return <ProcessIcon agent={kind} size={14} className="tab-icon" />;
  return <Terminal className="icon tab-icon" aria-label="Terminal" />;
}

function TrailMark({ mark, pinned }: { mark: TabMark; pinned: boolean }) {
  if (!mark) return null;
  if (mark.kind === "state") return <StateMark mark={mark.mark} title={mark.title} small={pinned} className={pinned ? "tab-pin-mark" : "tab-state"} />;
  if (pinned) return null;
  if (mark.kind === "port") return <span className="tab-port mono" title={mark.title}>{mark.port}</span>;
  return <span className="tab-unsaved" title={mark.title} aria-label={mark.title} />;
}

function TabItem({ tab: t, arrived, closable, editing, setEditing, commit }: { tab: Tab; arrived: boolean; closable: boolean; editing: Editing; setEditing: (e: Editing) => void; commit: () => void }) {
  const lead = useStore((s) => leadPane(t, s.panes));
  const agent = useStore((s) => tabAgent(t, s.agents));
  const dirty = useAnyDirty(paneIds(t.layout));
  const now = Date.now();
  const mark = useStore((s) => tabMark({ ...tabFacts(t, s), dirty }, now));
  const isEditing = editing?.id === t.id;
  const drag = useTabSortable(t.id, isEditing);
  const [preview, setPreview] = useState(false);
  const shortcut = useShortcuts();
  const startRename = () => (t.pinned ? renameTab(t) : setEditing({ id: t.id, value: t.title }));

  const el = (
    <div
      ref={drag.ref}
      {...drag.props}
      role="tab"
      aria-selected={t.is_active}
      style={drag.style}
      aria-label={t.pinned ? t.title : undefined}
      data-mark={mark?.kind}
      className={cx("tab", t.pinned && "tab-pinned", t.is_active && "tab-active", isEditing && "tab-editing", drag.className)}
      onMouseDown={(e) => {
        if (e.button === 1) closeTab(t.id);
      }}
      onClick={() => {
        if (!editing) activateTab(t.id);
      }}
      onDoubleClick={startRename}
      onContextMenu={(e) => openMenu(e, tabMenu(t, startRename), "tab")}
    >
      <TabIcon lead={lead} agent={agent} />
      {t.pinned ? null : isEditing ? (
        <input
          autoFocus
          className="tab-edit"
          aria-label="Tab name"
          value={editing.value}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => setEditing({ id: t.id, value: e.target.value })}
          onBlur={commit}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter") commit();
            if (e.key === "Escape") setEditing(null);
          }}
        />
      ) : (
        <span className="tab-title">
          <GlyphText text={tabLabel(t, lead)} effect="hitsujun" enter={arrived} />
        </span>
      )}
      {t.pinned ? (
        <TrailMark mark={mark} pinned />
      ) : (
        <span className="tab-trail">
          <span className="tab-mark">
            <TrailMark mark={mark} pinned={false} />
          </span>
          {closable && !isEditing && (
            <IconButton
              label="Close tab"
              shortcut={t.is_active ? shortcut("close_tab") : undefined}
              className="tab-close"
              onPointerDown={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                closeTab(t.id);
              }}
            >
              <X className="icon" />
            </IconButton>
          )}
        </span>
      )}
    </div>
  );

  if (t.is_active || !lead || lead.kind !== "terminal") return t.pinned ? <Tooltip content={t.title}>{el}</Tooltip> : el;
  return (
    <PreviewCard open={preview && !drag.busy} onOpenChange={setPreview}>
      <PreviewCardTrigger render={el} />
      <PreviewCardContent className="tab-tail">
        <TabTail paneId={lead.id} title={t.title} />
      </PreviewCardContent>
    </PreviewCard>
  );
}

function startPick(pick: NewTabPick, worktreeId: Id): void {
  setUi({ newTabPick: pick });
  if (pick === "terminal") void newTabIn(worktreeId);
  else void spawnAgent(pick, worktreeId, { newTab: true });
}

function PickIcon({ choice }: { choice: NewTabChoice }) {
  return choice.pick === "terminal" ? <Terminal className="icon" aria-hidden /> : <ProcessIcon agent={choice.pick} size={14} />;
}

/**
 * The new tab button. A click starts the last pick again. Resting on it opens the list under it: the agents by
 * number, then the terminal by T. The last pick has the light ground, so the list shows what a click starts.
 */
function NewTabButton({ worktreeId }: { worktreeId: Id }) {
  const last = useStore((s) => lastNewTabPick(s.ui.newTabPick));
  const [open, setOpen] = useState(false);
  const pick = (p: NewTabPick) => {
    setOpen(false);
    startPick(p, worktreeId);
  };
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      const p = e.metaKey || e.ctrlKey || e.altKey ? null : pickForKey(e.key);
      if (!p) return;
      e.preventDefault();
      e.stopPropagation();
      pick(p);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, worktreeId]);
  const item = (c: NewTabChoice) => (
    <DropdownMenuItem key={c.pick} icon={<PickIcon choice={c} />} shortcut={c.key} className={cx(c.pick === last && "menu-item-last")} onClick={() => pick(c.pick)}>
      {c.label}
    </DropdownMenuItem>
  );
  return (
    <DropdownMenu
      open={open}
      modal={false}
      onOpenChange={(next, details) => {
        if (details.reason !== "trigger-press") setOpen(next);
      }}
    >
      <DropdownMenuTrigger
        openOnHover
        delay={FLYOUT_DELAY_MS}
        render={<Button variant="ghost" size="icon" className="tab-new" aria-label="New tab" onClick={() => pick(last)} />}
      >
        <Plus className="icon" />
      </DropdownMenuTrigger>
      <DropdownMenuContent className="new-tab-menu" sideOffset={6}>
        {NEW_TAB_AGENTS.map(item)}
        <DropdownMenuSeparator />
        {item(NEW_TAB_TERMINAL)}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function TabTail({ paneId, title }: { paneId: Id; title: string }) {
  const [lines, setLines] = useState<string[] | null>(null);
  useEffect(() => {
    let live = true;
    rpcParsed("pane_tail", z.array(z.string()), { pane_id: paneId, lines: TAIL_LINES })
      .then((l) => live && setLines(l))
      .catch(() => live && setLines([]));
    return () => {
      live = false;
    };
  }, [paneId]);
  return (
    <>
      <div className="popover-title">{title}</div>
      <pre className="tab-tail-lines">{lines === null ? "..." : lines.length ? lines.join("\n") : "no output yet"}</pre>
    </>
  );
}
