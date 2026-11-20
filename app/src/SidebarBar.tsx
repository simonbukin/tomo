import { Check, ChevronDown, ListFilter, Plus, SlidersHorizontal } from "lucide-react";
import { useState } from "react";
import { sidebarContext, sidebarOpenSpaces, sidebarPulls } from "./actions";
import { IconButton, Popover, PopoverContent, PopoverTrigger } from "./components/ui";
import { openMenu } from "./contextMenu";
import { useGlide } from "./glide";
import { NameField } from "./Home";
import { FilterMenu, type FilterScope } from "./HomeFilter";
import { filterSpaces, type HomeContext } from "./homeQuery";
import { deleteSidebarView, openSidebarView, saveSidebarView, SIDEBAR_BUILTIN_VIEWS, sidebarViewEdited, sidebarViewName, sidebarViews } from "./sidebarViews";
import { getState, setUi, useStore } from "./store";
import { SIDEBAR_PROPERTIES } from "./uiState";
import type { HomeGroup, SidebarDisplay, SidebarProperty, SidebarSort, Worktree } from "./types";

const GROUPS: { value: HomeGroup; label: string }[] = [
  { value: "machine", label: "Machine" },
  { value: "repo", label: "Repo" },
  { value: "state", label: "State" },
  { value: "tag", label: "Tag" },
  { value: "none", label: "None" },
];

const ORDERS: { value: SidebarSort; label: string }[] = [
  { value: "manual", label: "Manual" },
  { value: "name", label: "Name" },
  { value: "recent", label: "Last active" },
  { value: "created", label: "Created" },
];

const ORDER_NOTE: Partial<Record<SidebarSort, string>> = {
  manual: "Drag a space to move it. Nothing else moves it.",
  recent: "Agent work and the lines you send count. Opening a space does not, and nothing moves while the pointer is on the sidebar.",
};

const PROPERTY_LABEL: Record<SidebarProperty, string> = { repo: "Repo", branch: "Branch", agents: "Agents", status: "Status" };

const setSidebar = (patch: Partial<SidebarDisplay>): void => setUi({ sidebar: { ...getState().ui.sidebar, ...patch } });

const toggleProperty = (on: readonly SidebarProperty[], p: SidebarProperty): SidebarProperty[] => SIDEBAR_PROPERTIES.filter((x) => (x === p ? !on.includes(p) : on.includes(x)));

function Segmented<T extends string>({ label, value, options, onPick }: { label: string; value: T; options: { value: T; label: string }[]; onPick: (v: T) => void }) {
  const glide = useGlide<HTMLSpanElement>(".seg-active");
  return (
    <span className="segmented home-seg side-seg" role="radiogroup" aria-label={label} ref={glide}>
      <span className="glide" aria-hidden />
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} className={`seg${value === o.value ? " seg-active" : ""}`} onClick={() => onPick(o.value)}>
          {o.label}
        </button>
      ))}
    </span>
  );
}

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="home-display-row home-toggle">
      <span>{label}</span>
      <input type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}

/** The sidebar's Display menu: the grouping, the order, the switches, and what each row shows. */
export function SidebarDisplayMenu({ d, sort }: { d: SidebarDisplay; sort: SidebarSort }) {
  const note = ORDER_NOTE[sort];
  return (
    <div className="home-display side-display">
      <div className="side-display-key">Group by</div>
      <Segmented label="Group by" value={d.group} options={GROUPS} onPick={(group) => setSidebar({ group })} />
      <div className="side-display-key">Order by</div>
      <Segmented label="Order by" value={sort === "attention" ? "recent" : sort} options={ORDERS} onPick={(sidebarSort) => setUi({ sidebarSort })} />
      {note && <p className="side-display-note">{note}</p>}
      <div className="home-pick-sep" />
      <Toggle label="Main branches" checked={d.showMain} onChange={(showMain) => setSidebar({ showMain })} />
      <Toggle label="Inbox on top" checked={d.inboxOnTop} onChange={(inboxOnTop) => setSidebar({ inboxOnTop })} />
      <Toggle label="Pinned on top" checked={d.pinnedOnTop} onChange={(pinnedOnTop) => setSidebar({ pinnedOnTop })} />
      <div className="home-pick-sep" />
      <div className="home-display-key home-display-props-head">Show on each row</div>
      <div className="home-props" role="group" aria-label="Show on each row">
        {SIDEBAR_PROPERTIES.map((p) => (
          <button key={p} type="button" className="home-prop" aria-pressed={d.properties.includes(p)} onClick={() => setSidebar({ properties: toggleProperty(d.properties, p) })}>
            {PROPERTY_LABEL[p]}
          </button>
        ))}
      </div>
    </div>
  );
}

/** The view menu: every view with how many open spaces it shows, then Save as view while the display differs from its view. */
function ViewMenu({ d, sort, list, ctx, close }: { d: SidebarDisplay; sort: SidebarSort; list: readonly Worktree[]; ctx: HomeContext; close: () => void }) {
  const [naming, setNaming] = useState(false);
  const edited = sidebarViewEdited(d, sort);
  const pick = (id: string) => {
    const next = openSidebarView(d, id);
    if (next) setUi(next);
    close();
  };
  const menu = (e: React.MouseEvent, id: string) =>
    !SIDEBAR_BUILTIN_VIEWS.some((v) => v.id === id) && openMenu(e, [{ label: "Delete view", danger: true, run: () => setSidebar(deleteSidebarView(getState().ui.sidebar, id)) }], "sidebar-view");
  return (
    <div className="home-pick" role="listbox" aria-label="Views">
      <div className="home-pick-list">
        {sidebarViews(d).map((v) => (
          <button key={v.id} type="button" role="option" aria-selected={d.view === v.id} className="home-pick-item" onClick={() => pick(v.id)} onContextMenu={(e) => menu(e, v.id)}>
            <span className="home-pick-lead">{d.view === v.id && !edited && <Check className="icon" />}</span>
            <span className="home-pick-label">{v.name}</span>
            <span className="home-pick-count">{filterSpaces(list, { chips: v.chips, query: "", showArchived: false }, ctx).length}</span>
          </button>
        ))}
      </div>
      {edited && (
        <>
          <div className="home-pick-sep" />
          {naming ? (
            <NameField initial={sidebarViewName(d, sort, list, ctx)} label="View name" onDone={(name) => (name && setSidebar(saveSidebarView(d, sort, name)), setNaming(false), name && close())} />
          ) : (
            <button type="button" className="home-pick-item" onClick={() => setNaming(true)}>
              <span className="home-pick-lead">
                <Plus className="icon" />
              </span>
              <span className="home-pick-label">Save as view</span>
              <span />
            </button>
          )}
        </>
      )}
    </div>
  );
}

/**
 * The line under Home: the view button, named after what the sidebar shows, with a dot while it differs from its
 * view; then Filter, with how many values it uses, and Display.
 */
export function SidebarBar() {
  const s = useStore((x) => x);
  const pulls = useStore(sidebarPulls);
  const [viewsOpen, setViewsOpen] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const d = s.ui.sidebar;
  const sort = s.ui.sidebarSort;
  const list = sidebarOpenSpaces(s);
  const ctx = sidebarContext(s, pulls);
  const scope: FilterScope = { list, input: { chips: d.chips, query: "", showArchived: false }, ctx };
  const used = d.chips.reduce((n, c) => n + c.values.length, 0);
  const edited = sidebarViewEdited(d, sort);
  return (
    <div className="side-bar">
      <Popover open={viewsOpen} onOpenChange={setViewsOpen}>
        <PopoverTrigger className="side-view" data-open={viewsOpen || undefined}>
          <span className="side-view-name">{sidebarViewName(d, sort, list, ctx)}</span>
          {edited && <span className="side-view-edited" title="Changed, not saved" />}
          <span className="side-view-n">{filterSpaces(list, scope.input, ctx).length}</span>
          <ChevronDown className="icon" aria-hidden />
        </PopoverTrigger>
        <PopoverContent align="start" className="home-pop side-pop-views">
          <ViewMenu d={d} sort={sort} list={list} ctx={ctx} close={() => setViewsOpen(false)} />
        </PopoverContent>
      </Popover>
      <span className="spacer" />
      <Popover open={filterOpen} onOpenChange={setFilterOpen}>
        <PopoverTrigger render={<IconButton label="Filter" className="side-tool" data-lit={used > 0 || undefined} />}>
          <ListFilter className="icon" />
          {used > 0 && <span className="side-badge">{used}</span>}
        </PopoverTrigger>
        <PopoverContent align="end" className="home-pop home-pop-filter">
          <FilterMenu scope={scope} chips={d.chips} onChips={(chips) => setSidebar({ chips })} />
          {used > 0 && (
            <>
              <div className="home-pick-sep" />
              <button type="button" className="home-pick-item" onClick={() => setSidebar({ chips: [] })}>
                <span />
                <span className="home-pick-label">Clear filters</span>
                <span />
              </button>
            </>
          )}
        </PopoverContent>
      </Popover>
      <Popover>
        <PopoverTrigger render={<IconButton label="Display" className="side-tool" />}>
          <SlidersHorizontal className="icon" />
        </PopoverTrigger>
        <PopoverContent align="end" className="home-pop home-pop-display side-pop-display">
          <SidebarDisplayMenu d={d} sort={sort} />
        </PopoverContent>
      </Popover>
    </div>
  );
}
