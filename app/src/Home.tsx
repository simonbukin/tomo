import { ChevronDown, ListFilter, Plus, Search, SlidersHorizontal, Star, X } from "lucide-react";
import { openStartIn } from "./spaceOpeners";
import { DndContext, DragOverlay, PointerSensor, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent, type DragStartEvent } from "@dnd-kit/core";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { worktreeLinks } from "./addons";
import { Wordmark } from "./Brand";
import { bulkArchive, bulkPromptTags, openWorktree, setMetadata } from "./actions";
import { Button, IconButton, Popover, PopoverContent, PopoverTrigger } from "./components/ui";
import { homeEmpty } from "./emptyStates";
import { EmptyState } from "./states";
import { openMenu } from "./contextMenu";
import { agentsOf, allGroupKeys, filterSpaces, groupLabel, groupSpaces, movedTags, prFactOf, sortWorktrees, spacesInScope, STATE_MARK, ticketOf, townOf, worktreeStatus, type HomeContext, type PrFact, type SpaceGroup, type StateValue } from "./homeQuery";
import { deleteView, homeKey, homeViews, isBuiltin, listColumns, openView, renameView, saveView, suggestedName, viewCount, viewEdited, viewTitle, type HomeKey } from "./homeScope";
import { FilterChip, FilterMenu, type FilterScope } from "./HomeFilter";
import { DisplayMenu } from "./HomeDisplay";
import { HomeOverview, ReopenSection } from "./HomeOverview";
import { bulkMenu, worktreeMenu } from "./menus";
import { ago } from "./previewModel";
import { ProcessIcon } from "./ProcessIcon";
import { machineOf } from "./spaces";
import { SpaceAvatar } from "./SpaceAvatar";
import { StateMark, WorktreeMark } from "./StateMark";
import { clearSelection, getState, queryContext, repoName, setSelection, setState, setUi, useStore, visibleRepos, type State } from "./store";
import { RepoAvatar } from "./Sidebar";
import { ALL_VIEW } from "./uiState";
import { useGlide } from "./glide";
import { useFlip } from "./useFlip";
import type { AgentKind, HomeOptions, HomeProperty, Id, Worktree } from "./types";
import type { WorktreeLink } from "./addons/types";

const NO_LINKS: readonly WorktreeLink[] = [];

const linksOf = (s: State, w: Worktree): readonly WorktreeLink[] => (w.archived_at_ms ? NO_LINKS : worktreeLinks(s, w));

const prFacts = (s: State, list: readonly Worktree[]): Record<Id, PrFact> =>
  Object.fromEntries(list.flatMap((w) => {
    const pr = prFactOf(linksOf(s, w));
    return pr ? [[w.id, pr]] : [];
  }));

const typing = (el: EventTarget | null): boolean => el instanceof HTMLElement && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName) || !!el.closest(".xterm, .cm-editor"));

const floating = (el: EventTarget | null): boolean => el instanceof HTMLElement && !!el.closest(".popover, .menu-popup, .select-popup, .dialog, [role='dialog']");

const ROWS = ".home-row, .home-card";

/** Moves the focus to the next or the previous row of Home, or to the first one when no row has it. */
function stepRow(root: HTMLElement, by: 1 | -1): void {
  const rows = [...root.querySelectorAll<HTMLElement>(ROWS)];
  const at = rows.findIndex((r) => r === document.activeElement);
  const next = rows[at < 0 ? 0 : Math.max(0, Math.min(rows.length - 1, at + by))];
  next?.focus();
  next?.scrollIntoView({ block: "nearest" });
}

function toggleSelected(id: Id): void {
  const sel = new Set(getState().selection);
  if (sel.has(id)) sel.delete(id);
  else sel.add(id);
  setSelection(sel, id);
}

/** Home: views across the top, Search, Filter and Display, a chip row, then the spaces as a list or a board. */
export function Home() {
  const s = useStore((x) => x);
  const o = s.ui.home;
  const set = (patch: Partial<HomeOptions>) => setUi({ home: { ...getState().ui.home, ...patch } });
  const repos = visibleRepos(s);
  const known = useMemo(
    () => s.worktrees.filter((w) => (repos.some((r) => r.id === w.repo_id) || !s.repos.some((r) => r.id === w.repo_id)) && (s.ui.showMain || !w.is_main)),
    [s.worktrees, s.repos, s.ui.hiddenRepos, s.ui.showHiddenRepos, s.ui.showMain],
  );
  const ctx: HomeContext = useMemo(() => ({ ...queryContext(s), pulls: prFacts(s, known), machines: s.machines.map((m) => m.name), nowMs: Date.now() }), [s, known]);
  const input = { chips: o.chips, query: o.query, showArchived: o.showArchived };
  const scope: FilterScope = { list: known, input, ctx };
  const visible = sortWorktrees(filterSpaces(known, input, ctx), o.order, ctx);
  const groups = groupSpaces(visible, o.group, ctx, o.showEmpty ? allGroupKeys(known, o.group, ctx) : []);
  const overview = o.view === ALL_VIEW && o.chips.length === 0 && !o.query.trim();
  const live = s.worktrees.filter((w) => !w.archived_at_ms).length;
  const empty = homeEmpty(s.repos.length, live, visible.length);
  const [filterOpen, setFilterOpen] = useState(false);
  const [searching, setSearching] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const views = homeViews(o);
  const layoutKey = `${o.view}|${o.layout}|${o.group}|${JSON.stringify(o.chips)}`;
  const shown = useRef(layoutKey);
  useFlip(root, undefined, shown.current === layoutKey);
  useEffect(() => {
    shown.current = layoutKey;
  });

  const act = useRef<(k: HomeKey) => void>(() => {});
  act.current = (k) => {
    if (k.kind === "search") {
      setSearching(true);
      requestAnimationFrame(() => searchRef.current?.focus());
    } else if (k.kind === "filter") setFilterOpen(true);
    else if (k.kind === "clear") set({ chips: [], query: "" });
    else if (k.kind === "view") views[k.index] && set(openView(o, views[k.index].id));
    else if (root.current && (k.kind === "next" || k.kind === "prev")) stepRow(root.current, k.kind === "next" ? 1 : -1);
    else if (k.kind === "select") {
      const id = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>(ROWS)?.dataset.id;
      if (id) toggleSelected(id);
    }
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || typing(e.target) || floating(e.target)) return;
      if (e.key === "Escape" && getState().selection.size > 0) return clearSelection();
      const k = homeKey(e.key, e.shiftKey);
      if (!k) return;
      e.preventDefault();
      act.current(k);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const showSearch = searching || o.query.length > 0;
  const chipRow = o.chips.length > 0 || o.query.trim().length > 0;
  const total = spacesInScope(known, input).length;

  return (
    <div className="home" ref={root}>
      <div className="home-bar">
        <ViewTabs o={o} list={known} ctx={ctx} set={set} />
        <span className="spacer" />
        {showSearch ? (
          <label className="home-search">
            <Search className="icon" />
            <input
              ref={searchRef}
              aria-label="Search spaces"
              placeholder="Search spaces"
              value={o.query}
              onChange={(e) => set({ query: e.target.value })}
              onBlur={() => setSearching(false)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  set({ query: "" });
                  e.currentTarget.blur();
                } else if (e.key === "ArrowDown" && root.current) {
                  e.preventDefault();
                  stepRow(root.current, 1);
                }
              }}
            />
          </label>
        ) : (
          <button type="button" className="home-tb" onClick={() => act.current({ kind: "search" })}>
            <Search className="icon" />
            Search
            <kbd className="home-kbd">/</kbd>
          </button>
        )}
        <Popover open={filterOpen} onOpenChange={setFilterOpen}>
          <PopoverTrigger className="home-tb" data-open={filterOpen || undefined}>
            <ListFilter className="icon" />
            Filter
            <kbd className="home-kbd">F</kbd>
          </PopoverTrigger>
          <PopoverContent align="end" className="home-pop home-pop-filter">
            <FilterMenu scope={scope} chips={o.chips} onChips={(chips) => set({ chips })} />
          </PopoverContent>
        </Popover>
        <Popover>
          <PopoverTrigger className="home-tb">
            <SlidersHorizontal className="icon" />
            Display
          </PopoverTrigger>
          <PopoverContent align="end" className="home-pop home-pop-display">
            <DisplayMenu o={o} showMain={s.ui.showMain} set={set} setShowMain={(showMain) => setUi({ showMain })} />
          </PopoverContent>
        </Popover>
      </div>
      {chipRow && (
        <div className="home-chips">
          {o.chips.map((c) => <FilterChip key={c.field} chip={c} chips={o.chips} scope={scope} onChips={(chips) => set({ chips })} />)}
          <IconButton label="Add a filter" shortcut="F" className="home-chip-add" onClick={() => setFilterOpen(true)}>
            <Plus className="icon" />
          </IconButton>
          <span className="spacer" />
          <span className="home-count">{visible.length} of {total}</span>
          <button type="button" className="home-link" onClick={() => set({ chips: [], query: "" })}>Clear</button>
          {viewEdited(o) && o.chips.length > 0 && <SaveView o={o} list={known} ctx={ctx} set={set} />}
        </div>
      )}
      {overview && empty !== "no-repos" && <HomeOverview />}
      {empty === "no-repos" && (
        <div className="home-empty rise">
          <Wordmark height={28} />
          <EmptyState title="No repositories yet." detail="Add a Git repository. Tomo finds its worktrees." action={<Button variant="default" onClick={() => setState({ dialog: { kind: "add-repo" } })}>Add repository</Button>} />
        </div>
      )}
      {empty === "no-worktrees" && overview && <EmptyState title="No active spaces." action={<Button variant="default" onClick={() => openStartIn()}>New space</Button>} />}
      {empty !== "no-repos" && visible.length === 0 && !overview && <EmptyState title="No spaces match." action={<Button variant="link" onClick={() => set({ chips: [], query: "" })}>Clear filters</Button>} />}
      {visible.length > 0 && (o.layout === "board" ? <Board groups={groups} o={o} /> : <SpaceList groups={groups} o={o} set={set} />)}
      {overview && empty !== "no-repos" && <ReopenSection />}
      <SelectionBar />
    </div>
  );
}

/** The views across the top. The selected one slides; a saved one renames in place on a double click. */
function ViewTabs({ o, list, ctx, set }: { o: HomeOptions; list: readonly Worktree[]; ctx: HomeContext; set: (patch: Partial<HomeOptions>) => void }) {
  const glide = useGlide<HTMLDivElement>(".home-view-on");
  const [renaming, setRenaming] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const views = homeViews(o);
  const menu = (e: MouseEvent, id: string) =>
    !isBuiltin(id) &&
    openMenu(
      e,
      [
        { label: "Rename", run: () => setRenaming(id) },
        { label: "Delete view", danger: true, run: () => set(deleteView(o, id)) },
      ],
      "home-view",
    );
  return (
    <div className="home-views" role="tablist" aria-label="Views" ref={glide}>
      <span className="glide" aria-hidden />
      {views.map((v, i) =>
        renaming === v.id ? (
          <NameField key={v.id} initial={viewTitle(v, list, ctx)} label="View name" onDone={(name) => (name && set(renameView(o, v.id, name)), setRenaming(null))} />
        ) : (
          <button
            key={v.id}
            type="button"
            role="tab"
            aria-selected={o.view === v.id}
            title={i < 9 ? `${viewTitle(v, list, ctx)}, key ${i + 1}` : undefined}
            className={`home-view${o.view === v.id ? " home-view-on" : ""}`}
            onClick={() => set(openView(o, v.id))}
            onDoubleClick={() => !isBuiltin(v.id) && setRenaming(v.id)}
            onContextMenu={(e) => menu(e, v.id)}
          >
            {viewTitle(v, list, ctx)}
            <span className="home-view-n">{viewCount(list, v, o.showArchived, ctx)}</span>
          </button>
        ),
      )}
      {adding ? (
        <NameField initial={suggestedName(o.chips, list, ctx)} label="New view name" onDone={(name) => (name && set(saveView(o, name)), setAdding(false))} />
      ) : (
        <IconButton label="New view" className="home-view-add" onClick={() => setAdding(true)}>
          <Plus className="icon" />
        </IconButton>
      )}
    </div>
  );
}

/** A name edited in place: Return keeps it, Escape and a click away drop it. */
export function NameField({ initial, label, onDone }: { initial: string; label: string; onDone: (name: string | null) => void }) {
  const [name, setName] = useState(initial);
  const done = useRef(false);
  const finish = (value: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(value?.trim() || null);
  };
  return (
    <input
      className="home-name-field"
      aria-label={label}
      autoFocus
      value={name}
      size={Math.max(6, name.length + 1)}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => setName(e.target.value)}
      onBlur={() => finish(null)}
      onKeyDown={(e: ReactKeyboardEvent<HTMLInputElement>) => {
        if (e.key === "Enter") finish(name);
        else if (e.key === "Escape") finish(null);
        else return;
        e.preventDefault();
        e.stopPropagation();
      }}
    />
  );
}

function SaveView({ o, list, ctx, set }: { o: HomeOptions; list: readonly Worktree[]; ctx: HomeContext; set: (patch: Partial<HomeOptions>) => void }) {
  const [naming, setNaming] = useState(false);
  return naming ? (
    <NameField initial={suggestedName(o.chips, list, ctx)} label="View name" onDone={(name) => (name && set(saveView(o, name)), setNaming(false))} />
  ) : (
    <button type="button" className="home-link home-link-accent" onClick={() => setNaming(true)}>
      Save as view
    </button>
  );
}

const collapseKey = (o: HomeOptions, key: string): string => `${o.group}:${key}`;

function GroupMark({ group, groupKey }: { group: HomeOptions["group"]; groupKey: string }) {
  const repo = useStore((s) => (group === "repo" ? s.repos.find((r) => r.name === groupKey) : undefined));
  if (group === "state") return <StateMark mark={STATE_MARK[groupKey as StateValue] ?? null} hidden />;
  if (repo) return <RepoAvatar repo={repo} />;
  return null;
}

function SpaceList({ groups, o, set }: { groups: SpaceGroup[]; o: HomeOptions; set: (patch: Partial<HomeOptions>) => void }) {
  const style = { "--home-cols": listColumns(o.properties) } as CSSProperties;
  const order = groups.flatMap((g) => g.items.map((w) => w.id));
  const fold = (key: string) => {
    const k = collapseKey(o, key);
    set({ collapsed: o.collapsed.includes(k) ? o.collapsed.filter((x) => x !== k) : [...o.collapsed, k] });
  };
  return (
    <div className="home-list" style={style}>
      {groups.map((g) => {
        const folded = o.collapsed.includes(collapseKey(o, g.key));
        return (
          <section key={g.key || "all"} className="home-group" data-flip={`group:${g.key}`} data-folded={folded || undefined}>
            {o.group !== "none" && (
              <button type="button" className="home-group-head" aria-expanded={!folded} onClick={() => fold(g.key)}>
                <ChevronDown className="icon home-group-chevron" />
                <span className="home-group-mark">
                  <GroupMark group={o.group} groupKey={g.key} />
                </span>
                <span className="home-group-name">{groupLabel(g.key, o.group)}</span>
                <span className="home-group-count">{g.items.length}</span>
              </button>
            )}
            <div className="home-group-body">
              <div className="home-group-rows">
                {g.items.map((w) => <HomeRow key={w.id} w={w} o={o} order={order} />)}
              </div>
            </div>
          </section>
        );
      })}
    </div>
  );
}

const hasProp = (o: HomeOptions, p: HomeProperty): boolean => o.properties.includes(p);

/** Cmd-click toggles a space in the selection, Shift-click adds the run from the anchor. A plain click returns false. */
function selectClick(e: MouseEvent, w: Worktree, order: readonly Id[]): boolean {
  if (e.metaKey) {
    toggleSelected(w.id);
    return true;
  }
  if (!e.shiftKey) {
    clearSelection();
    return false;
  }
  const s = getState();
  const [a, b] = [order.indexOf(s.selectionAnchor ?? ""), order.indexOf(w.id)];
  const run = a >= 0 ? order.slice(Math.min(a, b), Math.max(a, b) + 1) : [w.id];
  setSelection(new Set([...s.selection, ...run]), s.selectionAnchor ?? w.id);
  return true;
}

function rowMenu(e: MouseEvent, w: Worktree): void {
  const sel = getState().selection;
  const many = sel.size > 1 && sel.has(w.id);
  openMenu(e, many ? bulkMenu([...sel]) : worktreeMenu(w), many ? "worktrees" : "worktree");
}

const open = (w: Worktree) => !w.archived_at_ms && !w.archiving && void openWorktree(w.id);

function useRowFacts(w: Worktree) {
  const links = useStore((s) => linksOf(s, w));
  const repo = useStore((s) => (w.kind === "loose" || !w.repo_id ? null : repoName(s, w.repo_id)));
  const selected = useStore((s) => s.selection.has(w.id));
  const selecting = useStore((s) => s.selection.size > 0);
  const kinds = useStore((s) => [...new Set(agentsOf(Object.values(s.agents), w.id).map((a) => a.kind))]);
  return { pr: prFactOf(links), ticket: ticketOf(links), town: townOf(links), repo, selected, selecting, kinds };
}

function Agents({ kinds }: { kinds: readonly AgentKind[] }) {
  return (
    <span className="home-agents">
      {kinds.map((k) => <ProcessIcon key={k} agent={k} size={12} />)}
    </span>
  );
}

const machineLabel = (w: Worktree): string => machineOf(w.id) ?? "This Mac";

const branchLabel = (w: Worktree): string => (w.detached ? `detached ${w.head.slice(0, 7)}` : (w.branch ?? ""));

const archivedWord = (w: Worktree): string | null => (w.archived_at_ms ? (w.archiving ? "archiving…" : "archived") : null);

/** A dense Home row: one line, every property in a fixed column. */
function HomeRow({ w, o, order }: { w: Worktree; o: HomeOptions; order: readonly Id[] }) {
  const f = useRowFacts(w);
  const g = w.git;
  const archived = !!w.archived_at_ms;
  const branch = branchLabel(w);
  return (
    <div
      role="button"
      tabIndex={0}
      data-nav
      data-id={w.id}
      data-flip={`row:${w.id}`}
      className="home-row"
      data-selected={f.selected || undefined}
      data-archived={archived || undefined}
      data-missing={(!w.exists && !archived) || undefined}
      title={w.path}
      onClick={(e) => selectClick(e, w, order) || open(w)}
      onKeyDown={(e) => e.key === "Enter" && e.target === e.currentTarget && open(w)}
      onContextMenu={(e) => rowMenu(e, w)}
    >
      <span className="home-row-state">{f.selecting ? <span className="home-check" data-on={f.selected || undefined} aria-label={f.selected ? "selected" : "not selected"} /> : <WorktreeMark w={w} />}</span>
      <SpaceAvatar w={w} />
      <span className="home-row-name">
        <span className="home-row-title">{w.name}</span>
        {w.is_main && <Star className="wt-main-star" aria-label="main worktree" />}
        {hasProp(o, "repo") && f.repo && <span className="home-row-repo">{f.repo}</span>}
        {archived && <span className="home-row-repo">{archivedWord(w)}</span>}
      </span>
      {hasProp(o, "branch") && <span className="home-row-branch mono">{branch}{g?.dirty ? " *" : ""}</span>}
      {hasProp(o, "agents") && <Agents kinds={f.kinds} />}
      {hasProp(o, "pr") && <span className="home-row-pr mono" style={{ color: f.pr?.color }} title={f.pr ? `${f.pr.text} ${f.pr.state}` : undefined}>{f.pr?.text ?? ""}</span>}
      {hasProp(o, "ticket") && <span className="home-row-quiet mono">{f.ticket ?? ""}</span>}
      {hasProp(o, "tags") && (
        <span className="home-row-tags">
          {w.metadata.tags.map((t) => <span key={t} className="home-tag">#{t}</span>)}
        </span>
      )}
      {hasProp(o, "town") && <span className="home-row-quiet">{f.town ?? ""}</span>}
      {hasProp(o, "diff") && (
        <span className="home-row-diff mono">
          {g && (g.insertions > 0 || g.deletions > 0) && (
            <>
              <span className="ins">+{g.insertions}</span> <span className="del">−{g.deletions}</span>
            </>
          )}
        </span>
      )}
      {hasProp(o, "machine") && <span className="home-row-quiet">{machineLabel(w)}</span>}
      {hasProp(o, "active") && <span className="home-row-age">{w.last_active_ms ? ago(w.last_active_ms) : ""}</span>}
    </div>
  );
}

function Board({ groups, o }: { groups: SpaceGroup[]; o: HomeOptions }) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));
  const [dragged, setDragged] = useState<Worktree | null>(null);
  const worktrees = useStore((s) => s.worktrees);
  const byTag = o.group === "tag";
  const cardOf = (data: Record<string, unknown> | undefined) => ({ w: worktrees.find((x) => x.id === data?.worktreeId), from: data?.from as string | undefined });
  const onDragStart = ({ active }: DragStartEvent) => setDragged(cardOf(active.data.current).w ?? null);
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    setDragged(null);
    const to = over?.data.current?.key as string | undefined;
    const { w, from } = cardOf(active.data.current);
    if (w && from !== undefined && to !== undefined && from !== to) void setMetadata(w.id, { tags: movedTags(w.metadata.tags, from, to) });
  };
  const order = groups.flatMap((g) => g.items.map((w) => w.id));
  return (
    <DndContext sensors={sensors} onDragStart={onDragStart} onDragEnd={onDragEnd} onDragCancel={() => setDragged(null)}>
      <div className="home-board" data-dragging={dragged ? "" : undefined}>
        {groups.map((g) => (
          <BoardColumn key={g.key || "all"} groupKey={g.key} droppable={byTag}>
            <div className="home-col-head">
              <span className="home-group-mark">
                <GroupMark group={o.group} groupKey={g.key} />
              </span>
              <span className="home-group-name">{o.group === "none" ? "All" : groupLabel(g.key, o.group)}</span>
              <span className="home-group-count">{g.items.length}</span>
            </div>
            <div className="home-col-cards">
              {g.items.map((w) => <WorktreeCard key={`${g.key}|${w.id}`} w={w} column={byTag ? g.key : undefined} order={order} />)}
            </div>
          </BoardColumn>
        ))}
      </div>
      <DragOverlay dropAnimation={null}>{dragged && <CardFace w={dragged} lifted />}</DragOverlay>
    </DndContext>
  );
}

/** A drop between tag columns swaps the source tag for the target tag. Order inside a column stays the configured sort. */
function BoardColumn({ groupKey, droppable, children }: { groupKey: string; droppable: boolean; children: ReactNode }) {
  const { setNodeRef, isOver, active } = useDroppable({ id: `col:${groupKey}`, data: { key: groupKey }, disabled: !droppable });
  const from = active?.data.current?.from as string | undefined;
  return (
    <section ref={setNodeRef} className="home-col" data-over={(isOver && from !== groupKey) || undefined}>
      {children}
    </section>
  );
}

function CardFace({ w, lifted = false }: { w: Worktree; lifted?: boolean }) {
  const f = useRowFacts(w);
  const branch = branchLabel(w);
  const archived = archivedWord(w);
  return (
    <div className="home-card-face" data-lifted={lifted || undefined}>
      <div className="home-card-top">
        <SpaceAvatar w={w} />
        <span className="home-card-name">{w.name}</span>
        {w.is_main && <Star className="wt-main-star" aria-label="main worktree" />}
        <Agents kinds={f.kinds} />
        <span className="home-card-mark">{f.selecting ? <span className="home-check" data-on={f.selected || undefined} /> : <WorktreeMark w={w} />}</span>
      </div>
      <div className="home-card-sub">
        {archived && <span className="home-row-repo">{archived}</span>}
        <span className="home-card-branch mono">{branch}</span>
        {f.pr && <span className="home-row-pr mono" style={{ color: f.pr.color }}>{f.pr.text}</span>}
        <span className="home-row-age">{w.last_active_ms ? ago(w.last_active_ms) : ""}</span>
      </div>
    </div>
  );
}

/**
 * A board card: the same who, state glyph and branch as a sidebar row. A card with a `column` drags to another tag
 * column; a space with two tags has a card in each.
 */
export function WorktreeCard({ w, column, order = [] }: { w: Worktree; column?: string; order?: readonly Id[] }) {
  const archived = !!w.archived_at_ms;
  const drag = useDraggable({ id: `${column ?? ""}|${w.id}`, data: { worktreeId: w.id, from: column }, disabled: column === undefined || archived || w.archiving });
  const selected = useStore((s) => s.selection.has(w.id));
  const needs = useStore((s) => worktreeStatus(w, queryContext(s)) === "needs");
  return (
    <div
      ref={drag.setNodeRef}
      {...drag.attributes}
      {...drag.listeners}
      role="button"
      tabIndex={0}
      data-nav
      data-id={w.id}
      data-flip={`card:${column ?? ""}:${w.id}`}
      className="home-card"
      data-needs={needs || undefined}
      data-selected={selected || undefined}
      data-archived={archived || undefined}
      data-dragging={drag.isDragging || undefined}
      title={w.path}
      onClick={(e) => selectClick(e, w, order) || open(w)}
      onKeyDown={(e) => e.key === "Enter" && e.target === e.currentTarget && open(w)}
      onContextMenu={(e) => rowMenu(e, w)}
    >
      <CardFace w={w} />
    </div>
  );
}

/** The bar at the foot of Home while spaces are selected: the count and the two common actions. */
function SelectionBar() {
  const count = useStore((s) => s.selection.size);
  if (count === 0) return null;
  const ids = () => [...getState().selection];
  return (
    <div className="home-selection rise" role="toolbar" aria-label="Selected spaces">
      <span className="home-selection-count">{count} selected</span>
      <Button size="sm" onClick={() => bulkPromptTags(ids())}>Tag…</Button>
      <Button size="sm" onClick={() => bulkArchive(ids())}>Archive…</Button>
      <IconButton label="Clear selection" shortcut="Esc" onClick={clearSelection}>
        <X className="icon" />
      </IconButton>
    </div>
  );
}

