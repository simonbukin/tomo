import { Select } from "./components/ui";
import { useGlide } from "./glide";
import { PROPERTY_LABEL, toggleProperty } from "./homeScope";
import { HOME_PROPERTIES } from "./uiState";
import type { HomeGroup, HomeOptions, HomeOrder } from "./types";

const GROUPS: { value: HomeGroup; label: string }[] = [
  { value: "state", label: "Agent state" },
  { value: "repo", label: "Repo" },
  { value: "tag", label: "Tag" },
  { value: "machine", label: "Machine" },
  { value: "none", label: "No grouping" },
];

const ORDERS: { value: HomeOrder; label: string }[] = [
  { value: "recent", label: "Last active" },
  { value: "created", label: "Created" },
  { value: "name", label: "Name" },
];

const LAYOUTS = [
  { value: "list", label: "List" },
  { value: "board", label: "Board" },
] as const;

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="home-display-row home-toggle">
      <span>{label}</span>
      <input type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}

/** The Display menu: layout, grouping, ordering, three toggles, and the properties that pick the columns. */
export function DisplayMenu({ o, showMain, set, setShowMain }: { o: HomeOptions; showMain: boolean; set: (patch: Partial<HomeOptions>) => void; setShowMain: (on: boolean) => void }) {
  const glide = useGlide<HTMLSpanElement>(".seg-active");
  return (
    <div className="home-display">
      <div className="home-display-row">
        <span className="home-display-key">Layout</span>
        <span className="segmented home-seg" role="radiogroup" aria-label="Layout" ref={glide}>
          <span className="glide" aria-hidden />
          {LAYOUTS.map((l) => (
            <button key={l.value} type="button" role="radio" aria-checked={o.layout === l.value} className={`seg${o.layout === l.value ? " seg-active" : ""}`} onClick={() => set({ layout: l.value })}>
              {l.label}
            </button>
          ))}
        </span>
      </div>
      <div className="home-display-row">
        <span className="home-display-key">Grouping</span>
        <Select size="sm" aria-label="Grouping" value={o.group} options={GROUPS} onValueChange={(group) => set({ group })} />
      </div>
      <div className="home-display-row">
        <span className="home-display-key">Ordering</span>
        <Select size="sm" aria-label="Ordering" value={o.order} options={ORDERS} onValueChange={(order) => set({ order })} />
      </div>
      <div className="home-pick-sep" />
      <Toggle label="Show archived" checked={o.showArchived} onChange={(showArchived) => set({ showArchived })} />
      <Toggle label="Show main worktrees" checked={showMain} onChange={setShowMain} />
      <Toggle label="Show empty groups" checked={o.showEmpty} onChange={(showEmpty) => set({ showEmpty })} />
      <div className="home-pick-sep" />
      <div className="home-display-key home-display-props-head">Properties</div>
      <div className="home-props" role="group" aria-label="Properties">
        {HOME_PROPERTIES.map((p) => (
          <button key={p} type="button" className="home-prop" aria-pressed={o.properties.includes(p)} onClick={() => set({ properties: toggleProperty(o.properties, p) })}>
            {PROPERTY_LABEL[p]}
          </button>
        ))}
      </div>
    </div>
  );
}
