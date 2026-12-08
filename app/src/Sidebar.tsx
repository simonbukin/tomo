import { Check, Ellipsis, House, Pin, RotateCw, Star, X } from "lucide-react";
import { useSettlingBlur } from "./settleFocus";
import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { restrictToFirstScrollableAncestor, restrictToVerticalAxis } from "@dnd-kit/modifiers";
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { homeSince, repoAvatar } from "./addons";
import { activityView } from "./activityKinds";
import { archiveWorktree, bulkArchive, bulkPromptTags, dismissNeeds, openWorktree, restoreWorktree, runAction, setMetadata, sidebarOf, sidebarPulls } from "./actions";
import { SidebarBar } from "./SidebarBar";
import { Button, Collapsible, CollapsiblePanel, cx, DropdownMenu, DropdownMenuContent, DropdownMenuTrigger, HoverCard, IconButton, MenuItems, type MenuItem } from "./components/ui";
import { openMenu } from "./contextMenu";
import { agentTitle } from "./glyphs";
import { GroupHead, MachineEmpty, MachineFix, MachineStatus, NewSpaceHere } from "./MachineHead";
import { openMachineMenu, RENAME_EVENT, useOffline, useRowLead, useTurnStart } from "./sidebarActions";
import { useEveryMinute } from "./useEveryMinute";
import { bulkMenu, inboxRowMenu, worktreeMenu } from "./menus";
import { dismissible, needReason, needsContextOf } from "./needsYou";
import { usePointerHold } from "./pointerHold";
import { ProcessIcon } from "./ProcessIcon";
import { placeLine, retryOp, rowState } from "./rowModel";
import { SidebarHead } from "./shell/TopStrip";
import { useShortcuts } from "./shortcuts";
import { sinceStart, sinceYouLeft } from "./sinceYouLeft";
import { flatSpaces, hasSpacesOn, heldList, PINNED_KEY, type SidebarList } from "./sidebarList";
import { SpaceAvatar } from "./SpaceAvatar";
import { GlyphText } from "./GlyphText";
import { StateGlyph, StateWordView } from "./SpaceRowParts";
import { StateMark } from "./StateMark";
import { agentsOf, clearSelection, getState, setRowError, setSelection, setState, setUi, useStore, type State } from "./store";
import type { Id, Repo, SidebarSort, Worktree } from "./types";
import { useFlip } from "./useFlip";
import { useGlide } from "./glide";
import { WorktreePreview } from "./WorktreePreview";

const SORTS: SidebarSort[] = ["name", "recent", "created", "attention", "manual"];

/** The group key of the Inbox in `foldedGroups`. The pinned group uses `PINNED_KEY`, a machine its `orderKey`. */
const INBOX_KEY = "inbox";

type DragData = { kind: "worktree"; id: Id; list: string };

/** The orders that the person sees now, so a first drag into the manual sort moves only the dragged space. */
const shownOrder = (list: SidebarList): Record<string, Id[]> => ({ ...getState().ui.manualOrder, ...Object.fromEntries(list.groups.map((g) => [g.key, g.spaces.map((w) => w.id)])) });

/** The drop of one space on another in the same list: the pinned list, or the spaces of one machine. */
function dropSpace(list: SidebarList, from: DragData, to: DragData): void {
  const manualOrder = shownOrder(list);
  if (from.list === PINNED_KEY) {
    const ids = list.pinned.map((w) => w.id);
    const moved = arrayMove(ids, ids.indexOf(from.id), ids.indexOf(to.id));
    setUi({ sidebarSort: "manual", manualOrder, pinned: [...moved, ...getState().ui.pinned.filter((id) => !ids.includes(id))] });
    return;
  }
  const ids = manualOrder[from.list] ?? [];
  setUi({ sidebarSort: "manual", manualOrder: { ...manualOrder, [from.list]: arrayMove(ids, ids.indexOf(from.id), ids.indexOf(to.id)) } });
}

/** The live list, or while `holding` the list as the person last saw it with the new data in it. */
function useHeldList(live: SidebarList, holding: boolean): SidebarList {
  const shown = useRef(live);
  const list = holding ? heldList(shown.current, live) : live;
  useEffect(() => {
    shown.current = list;
  });
  return list;
}

/** What a group head's menu offers on every group: the sort, the hidden repositories, and a refresh. */
const listMenu = (ui: State["ui"]): MenuItem[] => [
  { label: "sort by", submenu: SORTS.map((s) => ({ label: s === "manual" ? "manual (drag rows)" : s, checked: ui.sidebarSort === s, run: () => setUi({ sidebarSort: s }) })) },
  { label: "show hidden repos", checked: ui.showHiddenRepos, run: () => setUi({ showHiddenRepos: !ui.showHiddenRepos }) },
  { label: "add repository…", run: () => setState({ dialog: { kind: "add-repo" } }) },
  { label: "refresh", run: () => runAction("refresh", "menu") },
];

const toggleFold = (key: string): void => {
  const folded = getState().ui.foldedGroups;
  setUi({ foldedGroups: folded.includes(key) ? folded.filter((k) => k !== key) : [...folded, key] });
};

/** How many things happened since the person last had Home in front of them. Home's own summary lists them. */
const homeNews = (s: State): number => {
  if (s.ui.view === "home") return 0;
  const sinceMs = sinceStart(s.ui.homeSeenMs, Date.now());
  return sinceYouLeft({ sinceMs, attention: s.attention, agents: Object.values(s.agents), activity: s.activity, rule: activityView, extra: homeSince(s, sinceMs) }).since.length;
};

const machinesOf = (s: State) => s.machines;
const uiOf = (s: State) => s.ui;

export function Sidebar() {
  const listRef = useRef<HTMLDivElement>(null);
  const glide = useGlide<HTMLDivElement>('[aria-current="page"]');
  const pulls = useStore(sidebarPulls);
  const select = useCallback((s: State) => sidebarOf(s, pulls), [pulls]);
  const list = useHeldList(useStore(select), usePointerHold(listRef));
  const machines = useStore(machinesOf);
  const ui = useStore(uiOf);
  const active = ui.view === "worktree" ? ui.activeWorktreeId : null;
  const all = flatSpaces(list);
  const [dropped, setDropped] = useState(false);
  useFlip(listRef, undefined, !dropped);
  useEffect(() => {
    if (dropped) setDropped(false);
  }, [dropped]);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && clearSelection();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    const from = active.data.current as DragData | undefined;
    const to = over?.data.current as DragData | undefined;
    if (!over || !from || !to || active.id === over.id || from.list !== to.list) return;
    setDropped(true);
    dropSpace(list, from, to);
  };
  const open = (key: string) => !ui.foldedGroups.includes(key);
  const extra = listMenu(ui);
  const headMenu = (e: React.MouseEvent) => openMenu(e, extra, "sidebar");

  return (
    <aside className="sidebar">
      <SidebarHead />
      <div className="sidebar-scroll" ref={listRef}>
        <div className="sidebar-list" ref={glide}>
          <span className="glide" aria-hidden />
          <HomeHead current={ui.view === "home"} />
          <SidebarBar />
          <DndContext sensors={sensors} collisionDetection={closestCenter} modifiers={[restrictToVerticalAxis, restrictToFirstScrollableAncestor]} onDragEnd={onDragEnd}>
            {list.needs.length > 0 && <InboxGroup spaces={list.needs} active={active} open={open(INBOX_KEY)} onContextMenu={headMenu} />}
            {list.pinned.length > 0 && (
              <SpaceGroup groupKey={PINNED_KEY} label="Pinned" open={open(PINNED_KEY)} value={list.pinned.length} onContextMenu={headMenu}>
                <Rows listKey={PINNED_KEY} spaces={list.pinned} active={active} siblings={all} />
              </SpaceGroup>
            )}
            {all.length > 0 &&
              list.groups.map(({ key, label, machine, spaces }) => {
                if (machine === undefined) {
                  if (!label) return <Rows key={key} listKey={key} spaces={spaces} active={active} siblings={all} />;
                  return (
                    <SpaceGroup key={key} groupKey={key} label={label} open={open(key)} value={spaces.length} onContextMenu={headMenu}>
                      <Rows listKey={key} spaces={spaces} active={active} siblings={all} />
                    </SpaceGroup>
                  );
                }
                const m = machine ? (machines.find((x) => x.name === machine) ?? null) : null;
                if (machine && !m && spaces.length === 0) return null;
                return (
                  <SpaceGroup
                    key={key}
                    groupKey={key}
                    label={m?.name ?? label}
                    open={open(key)}
                    value={spaces.length}
                    extra={m && <MachineStatus machine={m} />}
                    aside={m && <MachineFix machine={m} />}
                    actions={<NewSpaceHere machine={m} />}
                    onContextMenu={m ? (e) => openMachineMenu(e, m, extra) : headMenu}
                  >
                    <Rows listKey={key} spaces={spaces} active={active} siblings={all} />
                    {!hasSpacesOn(list, machine) && <MachineEmpty machine={m} />}
                  </SpaceGroup>
                );
              })}
          </DndContext>
          {all.length === 0 && <EmptySidebar />}
        </div>
      </div>
      <SelectionBar />
    </aside>
  );
}

function EmptySidebar() {
  const shortcut = useShortcuts();
  return (
    <div className="sidebar-empty">
      No open spaces. Make one with <kbd>{shortcut("new_space") || "the plus button"}</kbd>, or open one from Home.
    </div>
  );
}

/** The first line of the sidebar: Home, with how many things are new there since the person last looked. */
function HomeHead({ current }: { current: boolean }) {
  const news = useStore(homeNews);
  const shortcut = useShortcuts();
  const key = shortcut("home");
  return (
    <button type="button" className="side-home" aria-current={current ? "page" : undefined} title={key ? `Home ${key}` : "Home"} onClick={() => setUi({ view: "home" })}>
      <span className="group-lead">
        <House className="icon" aria-hidden />
      </span>
      <span className="group-label">Home</span>
      <span className="group-value">{news > 0 ? `${news} new` : ""}</span>
    </button>
  );
}

/** A group of the sidebar: its head, then its rows, which fold with an eased height. */
function SpaceGroup({ groupKey, label, open, value, extra, aside, actions, onContextMenu, className, children }: { groupKey: string; label: string; open: boolean; value?: ReactNode; extra?: ReactNode; aside?: ReactNode; actions?: ReactNode; onContextMenu?: (e: React.MouseEvent) => void; className?: string; children: ReactNode }) {
  return (
    <Collapsible open={open} onOpenChange={() => toggleFold(groupKey)} className={cx("side-group", className)}>
      <section aria-label={label}>
        <GroupHead label={label} open={open} onToggle={() => toggleFold(groupKey)} value={value} extra={extra} aside={aside} actions={actions} flip={`head:${groupKey}`} onContextMenu={onContextMenu} />
        <CollapsiblePanel className="group-body">{children}</CollapsiblePanel>
      </section>
    </Collapsible>
  );
}

/**
 * The spaces that need you, on any machine, above every group. One line each: the tile, the name, and the glyph whose
 * tooltip says why. A space here is not repeated below: it moves here while it needs you and moves back after.
 */
function InboxGroup({ spaces, active, open, onContextMenu }: { spaces: Worktree[]; active: Id | null; open: boolean; onContextMenu: (e: React.MouseEvent) => void }) {
  const clearable = useStore((s) => spaces.filter((w) => dismissible(w, needsContextOf(s))).map((w) => w.id));
  const clear = clearable.length > 0 && (
    <button type="button" className="group-clear" title="Resolve the reviews and mark the crashes as seen. No process stops." onClick={() => dismissNeeds(clearable)}>
      Clear
    </button>
  );
  return (
    <SpaceGroup groupKey={INBOX_KEY} label="Inbox" open={open} value={spaces.length} aside={clear} onContextMenu={onContextMenu} className="inbox-group">
      {spaces.map((w) => (
        <InboxRow key={w.id} w={w} active={w.id === active} canDismiss={clearable.includes(w.id)} />
      ))}
    </SpaceGroup>
  );
}

function InboxRow({ w, active, canDismiss }: { w: Worktree; active: boolean; canDismiss: boolean }) {
  const reason = useStore((s) => needReason(w, needsContextOf(s)));
  const offline = useOffline(w);
  const menu = (): MenuItem[] => (canDismiss ? inboxRowMenu(w, () => dismissNeeds([w.id])) : worktreeMenu(w));
  return (
    <HoverCard side="right" content={<WorktreePreview w={w} />}>
      <div
        className={cx("wt-row", "wt-inbox", active && "wt-active", offline && "wt-offline")}
        role="button"
        tabIndex={0}
        aria-current={active ? "page" : undefined}
        data-flip={`inbox:${w.id}`}
        onClick={() => openWorktree(w.id)}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
          e.preventDefault();
          openWorktree(w.id);
        }}
        onContextMenu={(e) => openMenu(e, menu(), "worktree")}
      >
        <SpaceAvatar w={w} />
        <span className="wt-main">
          <span className="wt-name">
            <GlyphText className="wt-name-text" text={w.name} />
          </span>
        </span>
        <span className="wt-state">
          <span className="wt-glyph">{reason && <StateMark mark={reason.mark} title={reason.text} />}</span>
          {canDismiss && (
            <IconButton
              label="Dismiss"
              className="wt-dismiss"
              onClick={(e) => {
                e.stopPropagation();
                dismissNeeds([w.id]);
              }}
            >
              <X className="icon" />
            </IconButton>
          )}
        </span>
      </div>
    </HoverCard>
  );
}

/** One list of rows that a drag can reorder: the pinned spaces, or the spaces of one section. */
function Rows({ listKey, spaces, active, siblings }: { listKey: string; spaces: Worktree[]; active: Id | null; siblings: Worktree[] }) {
  return (
    <SortableContext items={spaces.map((w) => w.id)} strategy={verticalListSortingStrategy}>
      {spaces.map((w) => (
        <WorktreeRow key={w.id} w={w} active={w.id === active} siblings={siblings} sortable listKey={listKey} />
      ))}
    </SortableContext>
  );
}

export function RepoAvatar({ repo, size = 14 }: { repo: Repo; size?: number }) {
  const Avatar = repoAvatar();
  return Avatar && <Avatar repo={repo} size={size} />;
}

/** A ⌘-click toggles a row in the selection and a ⇧-click selects a range. A plain click clears it. */
function selectRow(e: { metaKey: boolean; shiftKey: boolean }, w: Worktree, siblings: Worktree[]): boolean {
  const s = getState();
  if (e.metaKey) {
    toggleSelected(w.id);
    return true;
  }
  if (e.shiftKey) {
    const ids = siblings.map((x) => x.id);
    const a = ids.indexOf(s.selectionAnchor ?? "");
    const b = ids.indexOf(w.id);
    const range = a >= 0 ? ids.slice(Math.min(a, b), Math.max(a, b) + 1) : [w.id];
    setSelection(new Set([...s.selection, ...range]), s.selectionAnchor ?? w.id);
    return true;
  }
  clearSelection();
  return false;
}

function toggleSelected(id: Id): void {
  const s = getState();
  const next = new Set(s.selection);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  setSelection(next, id);
}

/** The name of a space as a field: Return keeps the new name, Esc drops it, a click away keeps it. */
function RenameField({ w, done }: { w: Worktree; done: () => void }) {
  const [initial] = useState(w.metadata.display_name ?? w.name);
  const [value, setValue] = useState(initial);
  const keep = () => {
    const name = value.trim();
    if (name !== initial) void setMetadata(w.id, { display_name: name || null });
    done();
  };
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  const settlingBlur = useSettlingBlur(keep);
  return (
    <input
      className="wt-rename"
      aria-label={`Rename ${w.name}`}
      value={value}
      autoFocus
      spellCheck={false}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => setValue(e.target.value)}
      onBlur={settlingBlur}
      onClick={stop}
      onPointerDown={stop}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") keep();
        if (e.key === "Escape") done();
      }}
    />
  );
}

/** True when no hidden sidebar, folded group or closing panel holds the row. */
const shown = (row: HTMLElement | null): boolean => !!row && !row.closest("[hidden], [inert], .collapsible-panel[data-closed]");

function useRenaming(id: Id, row: RefObject<HTMLElement | null>): [boolean, (on: boolean) => void] {
  const [renaming, setRenaming] = useState(false);
  useEffect(() => {
    const start = (e: Event) => {
      if ((e as CustomEvent<Id>).detail !== id || e.defaultPrevented || !shown(row.current)) return;
      e.preventDefault();
      setRenaming(true);
    };
    window.addEventListener(RENAME_EVENT, start);
    return () => window.removeEventListener(RENAME_EVENT, start);
  }, [id, row]);
  return [renaming, setRenaming];
}

const retry = (w: Worktree, op: string): void => {
  const again = retryOp(op);
  if (again === "archive") archiveWorktree(w.id);
  else if (again === "restore") restoreWorktree(w.id);
  else setRowError(w.id, null);
};

/**
 * A space in the sidebar, on one grid: the tile, then the name with one mark per agent and the repository and branch
 * under it, then the state column with the most urgent glyph and one word. A failed operation takes the second line
 * and the state column until a retry or Esc. While a selection exists, the state column holds a checkbox.
 */
export function WorktreeRow({ w, active, siblings = [], sortable = false, listKey = "" }: { w: Worktree; active: boolean; siblings?: Worktree[]; sortable?: boolean; listKey?: string }) {
  const drag = useSortable({ id: w.id, data: { kind: "worktree", id: w.id, list: listKey } satisfies DragData, disabled: !sortable || !!w.archived_at_ms });
  const selected = useStore((s) => s.selection.has(w.id));
  const selecting = useStore((s) => s.selection.size > 0);
  const repo = useStore((s) => s.repos.find((r) => r.id === w.repo_id)?.name);
  const pinned = useStore((s) => s.ui.pinned.includes(w.id));
  const agents = useStore((s) => agentsOf(s, w.id));
  const error = useStore((s) => s.rowErrors[w.id] ?? null);
  const lead = useRowLead(w);
  const offline = useOffline(w);
  const rowRef = useRef<HTMLDivElement | null>(null);
  const [renaming, setRenaming] = useRenaming(w.id, rowRef);
  const shows = useStore((s) => s.ui.sidebar.properties);
  const archived = !!w.archived_at_ms;
  const turnStart = useTurnStart(lead);
  useEveryMinute();
  const state = rowState(w, lead, offline, Date.now(), turnStart);
  const place = placeLine(w, repo);
  const placeRepo = shows.includes("repo") ? place.repo : "";
  const placeWhere = shows.includes("branch") ? place.where : "";
  const menu = (): MenuItem[] => worktreeMenu(w);
  return (
    <HoverCard side="right" content={renaming ? null : <WorktreePreview w={w} />}>
      <div
        ref={(el) => {
          rowRef.current = el;
          drag.setNodeRef(el);
        }}
        {...drag.attributes}
        {...drag.listeners}
        style={{ transform: CSS.Translate.toString(drag.transform), transition: drag.transition }}
        data-flip={w.id}
        aria-current={active ? "page" : undefined}
        className={cx("wt-row", drag.isDragging && "wt-dragging", active && "wt-active", !w.exists && !archived && "wt-missing", archived && "wt-archived", w.archiving && "wt-archiving", selected && "wt-selected", offline && "wt-offline", error && "wt-error", renaming && "wt-renaming")}
        onClick={(e) => {
          if (!selectRow(e, w, siblings) && !archived && !w.archiving) openWorktree(w.id);
        }}
        onKeyDown={(e) => {
          drag.listeners?.onKeyDown?.(e);
          if (e.key === "Escape" && error) setRowError(w.id, null);
          if (e.key === "F2") setRenaming(true);
        }}
        onContextMenu={(e) => {
          const sel = getState().selection;
          const many = sel.size > 1 && sel.has(w.id);
          openMenu(e, many ? bulkMenu([...sel]) : menu(), many ? "worktrees" : "worktree");
        }}
      >
        <SpaceAvatar w={w} />
        <span className="wt-main">
          <span className="wt-name" onDoubleClick={() => !archived && setRenaming(true)}>
            {renaming ? <RenameField w={w} done={() => setRenaming(false)} /> : <GlyphText className="wt-name-text" text={w.name} />}
            {!renaming && shows.includes("agents") && agents.length > 0 && (
              <span className="wt-agents">
                {agents.map((a) => (
                  <ProcessIcon key={a.pane_id} agent={a.kind} size={12} className="wt-agent" />
                ))}
              </span>
            )}
            {w.is_main && <Star className="wt-main-star" aria-label="main worktree" />}
            {pinned && <Pin className="wt-pin" aria-label="pinned" />}
          </span>
          {error ? (
            <span className="wt-reason" role="alert">
              {error.op.charAt(0).toUpperCase() + error.op.slice(1)} failed: {error.message}
            </span>
          ) : (
            (placeRepo || placeWhere) && (
              <span className="wt-place" title={w.path}>
                {placeRepo && <span className="wt-repo">{placeRepo}</span>}
                {placeWhere && <span className="wt-branch">{placeWhere}</span>}
              </span>
            )
          )}
        </span>
        <span className="wt-state">
          {error ? (
            <Button
              size="sm"
              className="wt-retry"
              onClick={(e) => {
                e.stopPropagation();
                retry(w, error.op);
              }}
            >
              {retryOp(error.op) ? (
                <>
                  <RotateCw className="icon" aria-hidden />
                  Retry
                </>
              ) : (
                "Dismiss"
              )}
            </Button>
          ) : (
            <>
              <span className="wt-glyph">
                {selecting ? (
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={selected}
                    aria-label={`Select ${w.name}`}
                    className="wt-check"
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleSelected(w.id);
                    }}
                  >
                    {selected && <Check aria-hidden />}
                  </button>
                ) : (
                  <StateGlyph state={state} title={lead ? agentTitle(lead) : undefined} />
                )}
              </span>
              {state.word && shows.includes("status") && <StateWordView word={state.word} />}
              {!selecting && (
                <DropdownMenu>
                  <DropdownMenuTrigger render={<IconButton label="More" className="wt-more" onClick={(e) => e.stopPropagation()} />}>
                    <Ellipsis className="icon" />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <MenuItems items={menu} />
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </>
          )}
        </span>
      </div>
    </HoverCard>
  );
}

/** The bar that rises at the foot of the sidebar while spaces are selected: the count, the two common actions, clear. */
function SelectionBar() {
  const ids = useStore((s) => [...s.selection]);
  if (ids.length === 0) return null;
  return (
    <div className="selection-bar rise" role="toolbar" aria-label="Selection">
      <span className="selection-count">{ids.length} selected</span>
      <Button size="sm" onClick={() => bulkPromptTags(ids)}>
        Tag…
      </Button>
      <Button size="sm" onClick={() => bulkArchive(ids)}>
        Archive…
      </Button>
      <IconButton label="Clear selection" shortcut="Esc" className="selection-clear" onClick={clearSelection}>
        <X className="icon" />
      </IconButton>
    </div>
  );
}

