import { SpaceAvatar } from "./SpaceAvatar";
import { isLooseGroup, isOpenSpace, looseGroup, machineOf } from "./spaces";
import { MachineEmpty, MachineHead } from "./MachineHead";
import { machineSectionKey } from "./machineText";
import { AppWindow, ArrowDownUp, BellDot, Bot, ChevronDown, ChevronRight, Ellipsis, History, House, Layers, Pin, Plus, Star, type LucideIcon } from "lucide-react";
import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { restrictToFirstScrollableAncestor, restrictToVerticalAxis } from "@dnd-kit/modifiers";
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { addonApps, addonViews, repoAvatar } from "./addons";
import type { GlobalView } from "./addons/types";
import { LENSES, LENS_LABEL, lensGroups, PINNED_GROUP, type LensGroup } from "./lenses";
import { rosterSize } from "./agentRoster";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { dotClass } from "./glyphs";
import { useFlip } from "./useFlip";
import { SidebarHead } from "./shell/TopStrip";
import { openWorktree, runAction, toggleRepoCollapsed } from "./actions";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger, HoverCard, IconButton, MenuItems, RevealButton, type MenuItem } from "./components/ui";
import { openMenu } from "./contextMenu";
import { needsAttention } from "./homeQuery";
import { bulkMenu, repoMenu, worktreeMenu } from "./menus";
import { useShortcuts } from "./shortcuts";
import { clearSelection, getState, needsMe, queryContext, setSelection, setState, setUi, useStore, visibleRepos } from "./store";
import type { Id, Repo, SidebarSort, Worktree } from "./types";
import { useGlide } from "./glide";
import { WorktreePreview } from "./WorktreePreview";
import { RowLines, WorktreeLinks } from "./WorktreeLines";
import { WorktreeMark } from "./StateMark";
import { useRowInput } from "./rowInput";
import { needsYouOf, withoutSpaces } from "./needsYou";
import { branchFlags, branchText, rowGroups } from "./rowModel";

const SORTS: SidebarSort[] = ["name", "recent", "created", "attention", "manual"];

export function Sidebar() {
  const nav = useGlide<HTMLElement>('[aria-current="page"]');
  const repos = useStore(visibleRepos);
  const worktrees = useStore((s) => s.worktrees);
  const selectionSize = useStore((s) => s.selection.size);
  const agents = useStore((s) => s.agents);
  const attention = useStore((s) => s.attention);
  const ui = useStore((s) => s.ui);
  const needCount = useStore((s) => needsMe(s).length);
  const agentCount = rosterSize(Object.values(agents));
  const appCount = useStore((s) => addonApps(s).length);
  const shortcut = useShortcuts();
  const active = ui.view === "worktree" ? ui.activeWorktreeId : null;
  const ctx = useMemo(() => ({ repos, agents: Object.values(agents), attention }), [repos, agents, attention]);
  const shown = worktrees.filter((w) => isOpenSpace(w, active));
  const manual = ui.sidebarSort === "manual";
  const draggable = ui.lens === "repo";
  const machines = useStore((s) => s.machines);
  const machineNames = useMemo(() => machines.map((m) => m.name), [machines]);
  const groups = lensGroups(shown, ui.lens, ctx, { repos, sort: ui.sidebarSort, manualOrder: ui.manualOrder, repoOrder: ui.repoOrder, pinned: ui.pinned, machines: machineNames });
  const lensed = groups.filter((g) => g.key !== PINNED_GROUP);
  const needs = useStore(needsYouOf);
  const listed = withoutSpaces(groups, needs);
  const listRef = useRef<HTMLDivElement>(null);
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
  const currentOrder = (): Record<string, Id[]> => (manual ? ui.manualOrder : Object.fromEntries(lensed.map((g) => [g.key, g.items.map((w) => w.id)])));
  const currentRepoOrder = () => lensed.map((g) => g.key);
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    const from = active.data.current as DragData | undefined;
    const to = over?.data.current as DragData | undefined;
    if (!over || !from || !to || active.id === over.id || from.kind !== to.kind) return;
    if (from.kind === "repo") {
      const ids = currentRepoOrder();
      setDropped(true);
      setUi({ sidebarSort: "manual", manualOrder: currentOrder(), repoOrder: arrayMove(ids, ids.indexOf(from.id), ids.indexOf(to.id)) });
      return;
    }
    if (from.kind === "worktree" && to.kind === "worktree" && from.repoId === to.repoId) {
      const ids = lensed.find((g) => g.key === from.repoId)?.items.map((w) => w.id) ?? [];
      setDropped(true);
      setUi({ sidebarSort: "manual", manualOrder: { ...currentOrder(), [from.repoId]: arrayMove(ids, ids.indexOf(from.id), ids.indexOf(to.id)) }, repoOrder: currentRepoOrder() });
    }
  };
  const lensMenu = (): MenuItem[] => [
    ...LENSES.map((l) => ({ label: LENS_LABEL[l], checked: ui.lens === l, run: () => setUi({ lens: l }) })),
    { separator: true },
    { label: "add repository...", run: () => setState({ dialog: { kind: "add-repo" } }) },
    { label: "refresh", run: () => runAction("refresh", "menu") },
  ];
  const sortMenu = (): MenuItem[] => [
    ...SORTS.map((s) => ({ label: s === "manual" ? "manual (drag rows)" : s, checked: ui.sidebarSort === s, run: () => setUi({ sidebarSort: s }) })),
    { separator: true },
    { label: "show hidden repos", checked: ui.showHiddenRepos, run: () => setUi({ showHiddenRepos: !ui.showHiddenRepos }) },
  ];

  return (
    <aside className="sidebar">
      <SidebarHead />
      <nav className="side-nav" aria-label="Views" ref={nav}>
        <span className="glide" aria-hidden />
        <Destination id="home" label="home" icon={House} current={ui.view === "home"} shortcut={shortcut("home")} />
        <Destination id="activity" label="activity" icon={History} count={needCount} current={ui.view === "activity"} shortcut={shortcut("activity")} />
        <Destination id="agents" label="agents" icon={Bot} count={agentCount} current={ui.view === "agents"} shortcut={shortcut("agents")} />
        <Destination id="apps" label="apps" icon={AppWindow} count={appCount} current={ui.view === "apps"} shortcut={shortcut("apps")} />
        {addonViews().map((v) => (
          <ViewDestination key={v.id} view={v} current={ui.view === v.id} shortcut={shortcut(v.id)} />
        ))}
      </nav>
      <div className="side-lens">
        <span>{LENS_LABEL[ui.lens]}</span>
        <span className="side-lens-actions">
          <DropdownMenu>
            <DropdownMenuTrigger render={<IconButton label={`Group by: ${LENS_LABEL[ui.lens]}`} />}><Layers className="icon" /></DropdownMenuTrigger>
            <DropdownMenuContent align="end"><MenuItems items={lensMenu} /></DropdownMenuContent>
          </DropdownMenu>
          <DropdownMenu>
            <DropdownMenuTrigger render={<IconButton label={`Sort: ${ui.sidebarSort}`} />}><ArrowDownUp className="icon" /></DropdownMenuTrigger>
            <DropdownMenuContent align="end"><MenuItems items={sortMenu} /></DropdownMenuContent>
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
          <SortableContext items={lensed.map((g) => repoKey(g.key))} strategy={verticalListSortingStrategy}>
            {needs.length > 0 && <NeedsGroup spaces={needs} active={active} />}
            {listed.filter((g) => g.key === PINNED_GROUP).map((g) => (
              <Group key={g.key} group={g} active={active} />
            ))}
            {ui.lens === "repo" && machines.length > 0 && <MachineHead machine={null} open={openIn(listed, undefined)} />}
            {!(ui.lens === "repo" && machines.length > 0 && ui.collapsedRepos.includes(machineSectionKey(null))) &&
              listed.filter((g) => !g.machine && g.key !== PINNED_GROUP).map((g) => <Group key={g.key} group={g} active={active} sortable={draggable} />)}
            {ui.lens === "repo" &&
              machines.map((m) => {
                const own = listed.filter((g) => g.machine === m.name);
                const collapsed = ui.collapsedRepos.includes(machineSectionKey(m.name));
                return (
                  <Fragment key={machineSectionKey(m.name)}>
                    <MachineHead machine={m} open={openIn(listed, m.name)} />
                    {!collapsed && own.map((g) => <Group key={g.key} group={g} active={active} sortable={draggable} />)}
                    {!collapsed && own.length === 0 && <MachineEmpty machine={m} />}
                  </Fragment>
                );
              })}
          </SortableContext>
        </DndContext>
        {needs.length === 0 && groups.every((g) => g.items.length === 0) && (
          <div className="sidebar-empty">
            No open spaces. Make one with <kbd>{shortcut("new_space") || "the plus button"}</kbd>, or open one from Home.
          </div>
        )}
      </div>
    </aside>
  );
}

const openIn = (groups: LensGroup[], machine: string | undefined): number =>
  groups.filter((g) => g.machine === machine && g.key !== PINNED_GROUP).reduce((n, g) => n + g.items.length, 0);

/**
 * The spaces that need you, on any machine, above every other group. A space here is not repeated below: it moves
 * here while it needs you and moves back after, so each space and its lines show once.
 */
function NeedsGroup({ spaces, active }: { spaces: Worktree[]; active: string | null }) {
  return (
    <div className="repo-group needs-group" role="group" aria-label="needs you">
      <div className="section-label needs-head">
        <BellDot className="icon needs-icon" aria-hidden />
        <span className="needs-name">needs you</span>
        <span className="needs-count">{spaces.length}</span>
      </div>
      {spaces.map((w) => (
        <WorktreeRow key={w.id} sortId={`needs:${w.id}`} w={w} active={w.id === active} siblings={spaces} where={machineOf(w.id) ?? undefined} />
      ))}
    </div>
  );
}

/** One place to go. The id is the view id, so the row and its command agree. */
function Destination({ id, label, icon: Icon, count = 0, current, shortcut }: { id: string; label: string; icon: LucideIcon; count?: number; current: boolean; shortcut?: string }) {
  return (
    <button type="button" className="side-row" aria-current={current ? "page" : undefined} title={shortcut ? `${label} · ${shortcut}` : label} onClick={() => setUi({ view: id })}>
      <Icon className="icon" />
      <span>{label}</span>
      {count > 0 ? <span className="side-row-count">{count}</span> : <span />}
    </button>
  );
}

function ViewDestination({ view, current, shortcut }: { view: GlobalView; current: boolean; shortcut?: string }) {
  const count = useStore((s) => view.count?.(s) ?? 0);
  return <Destination id={view.id} label={view.label.toLowerCase()} icon={view.icon} count={count} current={current} shortcut={shortcut} />;
}

type DragData = { kind: "repo"; id: Id } | { kind: "worktree"; id: Id; repoId: Id };

const repoKey = (id: Id) => `repo:${id}`;

const openRepoHome = (repoId: Id) => setUi({ view: "home", home: { ...getState().ui.home, scope: { kind: "repo", repoId } } });

function Group({ group, active, sortable = false }: { group: LensGroup; active: string | null; sortable?: boolean }) {
  const { repo, items } = group;
  const drag = useSortable({ id: repoKey(group.key), data: { kind: "repo", id: group.key } satisfies DragData, disabled: !sortable || !group.key });
  const collapsed = useStore((s) => s.ui.collapsedRepos.includes(group.key));
  const hidden = useStore((s) => (repo ? s.ui.hiddenRepos.includes(repo.id) : false));
  const attention = useStore((s) => items.some((w) => needsAttention(w, queryContext(s))));
  const toggle = () => group.key && toggleRepoCollapsed(group.key);
  const rows = items.map((w) => (
    <WorktreeRow key={w.id} sortId={sortable ? w.id : `${group.key}:${w.id}`} w={w} active={w.id === active} siblings={items} sortable={sortable} />
  ));
  return (
    <div ref={drag.setNodeRef} className={`repo-group${drag.isDragging ? " is-dragging" : ""}`} style={{ transform: CSS.Translate.toString(drag.transform), transition: drag.transition }}>
      <div
        ref={drag.setActivatorNodeRef}
        className="section-label repo-head"
        data-flip={repoKey(group.key)}
        {...drag.attributes}
        {...drag.listeners}
        onClick={() => (repo?.id ? openRepoHome(repo.id) : toggle())}
        onContextMenu={(e) => repo?.id && openMenu(e, repoMenu(repo), "repo")}
      >
        <span className="repo-toggle" onClick={(e) => { e.stopPropagation(); toggle(); }}>{collapsed ? <ChevronRight className="icon chevron" /> : <ChevronDown className="icon chevron" />}</span>
        {repo && <RepoAvatar repo={repo} />}
        <span className="repo-name">{group.label}</span>
        {repo && !repo.exists && <span className="faint">missing</span>}
        {hidden && <span className="faint">hidden</span>}
        {collapsed && <span className="faint">{items.length}</span>}
        {collapsed && attention && <span className={dotClass("needs")} />}
        <RevealButton
          label={isLooseGroup(group.key) ? "new space" : "new worktree"}
          name={isLooseGroup(group.key) ? "New space" : `New worktree in ${group.label}`}
          className="repo-add"
          onClick={(e) => {
            e.stopPropagation();
            setState({ dialog: isLooseGroup(group.key) ? { kind: "new-space", mode: "loose", machine: group.machine ?? null } : { kind: "create-worktree", ...group.prefill } });
          }}
        >
          <Plus className="icon" />
        </RevealButton>
      </div>
      {!collapsed &&
        (sortable ? (
          <SortableContext items={items.filter((w) => !w.is_main && !w.archived_at_ms).map((w) => w.id)} strategy={verticalListSortingStrategy}>
            {rows}
          </SortableContext>
        ) : (
          rows
        ))}
    </div>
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
 * `where` names the machine of a space that shows outside its machine section.
 */
export function WorktreeRow({ w, active, siblings = [], sortable = false, sortId, where }: { w: Worktree; active: boolean; siblings?: Worktree[]; sortable?: boolean; sortId?: string; where?: string }) {
  const drag = useSortable({ id: sortId ?? w.id, data: { kind: "worktree", id: w.id, repoId: w.kind === "loose" ? looseGroup(machineOf(w.id)) : w.repo_id } satisfies DragData, disabled: !sortable || w.is_main || !!w.archived_at_ms });
  const selected = useStore((s) => s.selection.has(w.id));
  const groups = rowGroups(useRowInput(w));
  const archived = !!w.archived_at_ms;
  const busy = w.archiving;
  const pinned = useStore((s) => s.ui.pinned.includes(w.id));
  const spaceMark = !archived && !busy && groups.agents.length === 0;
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
          openMenu(e, sel.size > 1 && sel.has(w.id) ? bulkMenu([...sel]) : worktreeMenu(w), sel.size > 1 && sel.has(w.id) ? "worktrees" : "worktree");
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
          <DropdownMenuContent align="end"><MenuItems items={() => worktreeMenu(w)} /></DropdownMenuContent>
        </DropdownMenu>
        <span className="wt-branch" title={w.path}>
          {branchText(w)}
          {branchFlags(w).map((f) => <span key={f.text} className={f.bad ? "wt-flag wt-flag-bad" : "wt-flag"}>{f.text}</span>)}
        </span>
        <RowLines w={w} groups={groups} open={active} />
      </div>
    </HoverCard>
  );
}
