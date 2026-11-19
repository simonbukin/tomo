import { SpaceAvatar } from "./SpaceAvatar";
import { machineOf } from "./spaces";
import { MachineEmpty, MachineHead } from "./MachineHead";
import { ArrowDownUp, BellDot, Ellipsis, House, Pin, Plus, Star, X, type LucideIcon } from "lucide-react";
import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { restrictToFirstScrollableAncestor, restrictToVerticalAxis } from "@dnd-kit/modifiers";
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { repoAvatar } from "./addons";
import { Fragment, useEffect, useRef, useState } from "react";
import { useFlip } from "./useFlip";
import { SidebarHead } from "./shell/TopStrip";
import { dismissNeeds, openWorktree, runAction, sidebarOf } from "./actions";
import { dismissible, needsContextOf } from "./needsYou";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger, HoverCard, IconButton, MenuItems, type MenuItem } from "./components/ui";
import { openMenu } from "./contextMenu";
import { bulkMenu, worktreeMenu } from "./menus";
import { useShortcuts } from "./shortcuts";
import { clearSelection, getState, setSelection, setState, setUi, useStore, type State } from "./store";
import type { Id, Repo, SidebarSort, Worktree } from "./types";
import { useGlide } from "./glide";
import { WorktreePreview } from "./WorktreePreview";
import { RowLines, WorktreeLinks } from "./WorktreeLines";
import { WorktreeMark } from "./StateMark";
import { useRowInput } from "./rowInput";
import { branchFlags, branchText, rowGroups } from "./rowModel";
import { flatSpaces, heldList, orderKey, PINNED_KEY, showMachineHeads, type SidebarList } from "./sidebarList";
import { usePointerHold } from "./pointerHold";

const SORTS: SidebarSort[] = ["name", "recent", "created", "attention", "manual"];

type DragData = { kind: "worktree"; id: Id; list: string };

/** The orders that the person sees now, so a first drag into the manual sort moves only the dragged space. */
const shownOrder = (list: SidebarList): Record<string, Id[]> => Object.fromEntries(list.machines.map((m) => [orderKey(m.machine), m.spaces.map((w) => w.id)]));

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

const machinesOf = (s: State) => s.machines;

/** The live list, or while `holding` the list as the person last saw it with the new data in it. */
function useHeldList(live: SidebarList, holding: boolean): SidebarList {
  const shown = useRef(live);
  const list = holding ? heldList(shown.current, live) : live;
  useEffect(() => {
    shown.current = list;
  });
  return list;
}
const uiOf = (s: State) => s.ui;

export function Sidebar() {
  const nav = useGlide<HTMLElement>('[aria-current="page"]');
  const listRef = useRef<HTMLDivElement>(null);
  const list = useHeldList(useStore(sidebarOf), usePointerHold(listRef));
  const machines = useStore(machinesOf);
  const selectionSize = useStore((s) => s.selection.size);
  const ui = useStore(uiOf);
  const shortcut = useShortcuts();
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
  const sidebarMenu = (): MenuItem[] => [
    ...SORTS.map((s) => ({ label: s === "manual" ? "manual (drag rows)" : s, checked: ui.sidebarSort === s, run: () => setUi({ sidebarSort: s }) })),
    { separator: true },
    { label: "show hidden repos", checked: ui.showHiddenRepos, run: () => setUi({ showHiddenRepos: !ui.showHiddenRepos }) },
    { label: "add repository...", run: () => setState({ dialog: { kind: "add-repo" } }) },
    { label: "refresh", run: () => runAction("refresh", "menu") },
  ];
  const heads = showMachineHeads(list);

  return (
    <aside className="sidebar">
      <SidebarHead />
      <nav className="side-nav" aria-label="Views" ref={nav}>
        <span className="glide" aria-hidden />
        <Destination id="home" label="home" icon={House} current={ui.view === "home"} shortcut={shortcut("home")} />
      </nav>
      <div className="spaces-head">
        <span>spaces</span>
        <span className="spaces-head-actions">
          <DropdownMenu>
            <DropdownMenuTrigger render={<IconButton label={`Sort: ${ui.sidebarSort}`} />}><ArrowDownUp className="icon" /></DropdownMenuTrigger>
            <DropdownMenuContent align="end"><MenuItems items={sidebarMenu} /></DropdownMenuContent>
          </DropdownMenu>
          <IconButton label="New space" shortcut={shortcut("new_space")} onClick={() => runAction("new_space", "button")}><Plus className="icon" /></IconButton>
        </span>
      </div>
      <div className="sidebar-scroll" ref={listRef}>
        {selectionSize > 0 && (
          <div className="selection-bar">
            <span>{selectionSize} selected</span>
            <button className="link" onClick={clearSelection}>clear</button>
          </div>
        )}
        <DndContext sensors={sensors} collisionDetection={closestCenter} modifiers={[restrictToVerticalAxis, restrictToFirstScrollableAncestor]} onDragEnd={onDragEnd}>
          {list.needs.length > 0 && <NeedsGroup spaces={list.needs} active={active} siblings={all} />}
          <Rows listKey={PINNED_KEY} spaces={list.pinned} active={active} siblings={all} where />
          {list.machines.map(({ machine, spaces }) => {
            const m = machine ? machines.find((x) => x.name === machine) : null;
            return (
              <Fragment key={orderKey(machine)}>
                {heads && <MachineHead machine={m ?? null} flip={`head:${orderKey(machine)}`} />}
                <Rows listKey={orderKey(machine)} spaces={spaces} active={active} siblings={all} />
                {m && spaces.length === 0 && <MachineEmpty machine={m} />}
              </Fragment>
            );
          })}
        </DndContext>
        {all.length === 0 && (
          <div className="sidebar-empty">
            No open spaces. Make one with <kbd>{shortcut("new_space") || "the plus button"}</kbd>, or open one from Home.
          </div>
        )}
      </div>
    </aside>
  );
}

/** One list of rows that a drag can reorder: the pinned spaces, or the spaces of one machine. */
function Rows({ listKey, spaces, active, siblings, where = false }: { listKey: string; spaces: Worktree[]; active: Id | null; siblings: Worktree[]; where?: boolean }) {
  return (
    <SortableContext items={spaces.map((w) => w.id)} strategy={verticalListSortingStrategy}>
      {spaces.map((w) => (
        <WorktreeRow key={w.id} w={w} active={w.id === active} siblings={siblings} sortable listKey={listKey} where={where ? (machineOf(w.id) ?? undefined) : undefined} />
      ))}
    </SortableContext>
  );
}

/**
 * The spaces that need you, on any machine, above every other row. A space here is not repeated below: it moves
 * here while it needs you and moves back after, so each space and its lines show once.
 */
function NeedsGroup({ spaces, active, siblings }: { spaces: Worktree[]; active: string | null; siblings: Worktree[] }) {
  const clearable = useStore((s) => spaces.filter((w) => dismissible(w, needsContextOf(s))).map((w) => w.id));
  return (
    <div className="needs-group" role="group" aria-label="needs you">
      <div className="section-label needs-head" data-flip="head:needs">
        <BellDot className="icon needs-icon" aria-hidden />
        <span className="needs-name">needs you</span>
        {clearable.length > 0 && (
          <button type="button" className="link needs-dismiss-all" title="Resolve the reviews and mark the crashes as seen. No process stops." onClick={() => dismissNeeds(clearable)}>
            dismiss all
          </button>
        )}
        <span className="needs-count">{spaces.length}</span>
      </div>
      {spaces.map((w) => (
        <WorktreeRow key={w.id} sortId={`needs:${w.id}`} w={w} active={w.id === active} siblings={siblings} where={machineOf(w.id) ?? undefined} onDismiss={clearable.includes(w.id) ? () => dismissNeeds([w.id]) : undefined} />
      ))}
    </div>
  );
}

/** One place to go. The id is the view id, so the row and its command agree. */
function Destination({ id, label, icon: Icon, current, shortcut }: { id: string; label: string; icon: LucideIcon; current: boolean; shortcut?: string }) {
  return (
    <button type="button" className="side-row" aria-current={current ? "page" : undefined} title={shortcut ? `${label} · ${shortcut}` : label} onClick={() => setUi({ view: id })}>
      <Icon className="icon" />
      <span>{label}</span>
    </button>
  );
}

export function RepoAvatar({ repo, size = 14 }: { repo: Repo; size?: number }) {
  const Avatar = repoAvatar();
  return Avatar && <Avatar repo={repo} size={size} />;
}

function selectRow(e: React.MouseEvent, w: Worktree, siblings: Worktree[]): boolean {
  const s = getState();
  if (e.metaKey) {
    const next = new Set(s.selection);
    if (next.has(w.id)) next.delete(w.id);
    else next.add(w.id);
    setSelection(next, w.id);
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

/**
 * A space in the sidebar. Who is at the left: the space avatar on the name line, the program icon on each agent line.
 * Every state mark is in the trail column at the right. The name line has a mark only when no agent line has one.
 * The branch line starts with the repository of a worktree, quietly; a loose space has none.
 * `where` names the machine of a space that shows outside its machine's rows. `onDismiss` takes the space out of
 * the needs-you list, from a button on hover and from the context menu.
 */
export function WorktreeRow({ w, active, siblings = [], sortable = false, sortId, listKey = "", where, onDismiss }: { w: Worktree; active: boolean; siblings?: Worktree[]; sortable?: boolean; sortId?: string; listKey?: string; where?: string; onDismiss?: () => void }) {
  const drag = useSortable({ id: sortId ?? w.id, data: { kind: "worktree", id: w.id, list: listKey } satisfies DragData, disabled: !sortable || !!w.archived_at_ms });
  const selected = useStore((s) => s.selection.has(w.id));
  const repo = useStore((s) => (w.kind === "loose" ? undefined : s.repos.find((r) => r.id === w.repo_id)?.name));
  const groups = rowGroups(useRowInput(w));
  const archived = !!w.archived_at_ms;
  const busy = w.archiving;
  const pinned = useStore((s) => s.ui.pinned.includes(w.id));
  const spaceMark = !archived && !busy && groups.agents.length === 0;
  const branch = branchText(w);
  const menu = (): MenuItem[] => (onDismiss ? [{ label: "dismiss", run: onDismiss }, { separator: true }, ...worktreeMenu(w)] : worktreeMenu(w));
  return (
    <HoverCard side="right" content={<WorktreePreview w={w} />}>
      <div
        ref={drag.setNodeRef}
        {...drag.attributes}
        {...drag.listeners}
        style={{ transform: CSS.Translate.toString(drag.transform), transition: drag.transition }}
        data-flip={w.id}
        className={["wt-row", drag.isDragging && "wt-dragging", active && "wt-active", !w.exists && !archived && "wt-missing", archived && "wt-archived", busy && "wt-archiving", selected && "wt-selected"].filter(Boolean).join(" ")}
        onClick={(e) => { if (!selectRow(e, w, siblings) && !archived && !busy) openWorktree(w.id); }}
        onContextMenu={(e) => {
          const sel = getState().selection;
          openMenu(e, sel.size > 1 && sel.has(w.id) ? bulkMenu([...sel]) : menu(), sel.size > 1 && sel.has(w.id) ? "worktrees" : "worktree");
        }}
      >
        <span className="wt-mcell"><SpaceAvatar w={w} /></span>
        <span className="wt-name">
          <span className="wt-name-text">{w.name}</span>
          {w.is_main && <Star className="wt-main-star" aria-label="main worktree" />}
          {pinned && <Pin className="wt-pin" aria-label="pinned" />}
          {where && <span className="wt-where">on {where}</span>}
        </span>
        <span className="wt-links">
          <WorktreeLinks w={w} />
        </span>
        <span className="wt-trail">{spaceMark && <WorktreeMark w={w} />}</span>
        <DropdownMenu>
          <DropdownMenuTrigger render={<IconButton label="More" className="wt-more" onClick={(e) => e.stopPropagation()} />}><Ellipsis className="icon" /></DropdownMenuTrigger>
          <DropdownMenuContent align="end"><MenuItems items={menu} /></DropdownMenuContent>
        </DropdownMenu>
        {onDismiss && (
          <IconButton
            label="Dismiss"
            className="wt-dismiss"
            onClick={(e) => {
              e.stopPropagation();
              onDismiss();
            }}
          >
            <X className="icon" />
          </IconButton>
        )}
        {(repo || branch) && (
          <span className="wt-branch" title={w.path}>
            {repo && <span className="wt-repo">{repo}</span>}
            {branch}
            {branchFlags(w).map((f) => <span key={f.text} className={f.bad ? "wt-flag wt-flag-bad" : "wt-flag"}>{f.text}</span>)}
          </span>
        )}
        <RowLines w={w} groups={groups} open={active} />
      </div>
    </HoverCard>
  );
}
