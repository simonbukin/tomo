import { Archive, Check, ChevronRight, Clock, Crosshair, FolderGit2, GitBranch, GitMerge, ListFilter, MessageSquare, Monitor, Tag, X, type LucideIcon } from "lucide-react";
import { useRef, useState, type KeyboardEvent } from "react";
import { IconButton, Popover, PopoverContent } from "./components/ui";
import { FIELD_LABEL, fieldOptions, findInFilter, removeChip, setNegate, STATE_MARK, toggleValue, valueCounts, valueLabel, type FieldHit, type FieldOption, type FilterInput, type HomeContext, type StateValue } from "./homeQuery";
import { ProcessIcon } from "./ProcessIcon";
import { StateMark } from "./StateMark";
import type { AgentKind, HomeChip, HomeField, Worktree } from "./types";

const FIELD_ICON: Record<HomeField, LucideIcon> = { state: Crosshair, agent: MessageSquare, repo: FolderGit2, tag: Tag, machine: Monitor, pr: GitMerge, branch: GitBranch, active: Clock, archived: Archive };

const AGENT_KINDS: readonly string[] = ["claude", "codex", "pi", "opencode"];

/** The small mark before a value: the state glyph or the agent's logo. Other fields have none. */
function ValueMark({ field, value }: { field: HomeField; value: string }) {
  if (field === "state") return <StateMark mark={STATE_MARK[value as StateValue] ?? null} small hidden />;
  if (field === "agent" && AGENT_KINDS.includes(value)) return <ProcessIcon agent={value as AgentKind} size={12} />;
  return null;
}

export interface FilterScope {
  /** The spaces Home can show, before the chips. */
  list: readonly Worktree[];
  input: FilterInput;
  ctx: HomeContext;
}

const clampIndex = (i: number, n: number): number => (n === 0 ? 0 : Math.max(0, Math.min(n - 1, i)));

const STEP: Record<string, number> = { ArrowDown: 1, ArrowUp: -1 };

/**
 * The filter popover. With no field it lists the fields, and typed text finds fields and values together. With a field
 * it lists the values with checkboxes and live counts, then "Switch to is not". Space or Enter toggles the highlighted
 * value; Backspace in an empty field goes back to the fields.
 */
export function FilterMenu({ scope, chips, onChips, start = null }: { scope: FilterScope; chips: readonly HomeChip[]; onChips: (next: HomeChip[]) => void; start?: HomeField | null }) {
  const [field, setField] = useState<HomeField | null>(start);
  const [text, setText] = useState("");
  const [at, setAt] = useState(0);
  const pick = (f: HomeField | null) => {
    setField(f);
    setText("");
    setAt(0);
  };
  const back = () => pick(null);
  const toggle = (f: HomeField, value: string) => onChips(toggleValue(chips, f, value));
  if (field === null) {
    const hits = findInFilter(text, scope.list, scope.ctx);
    const choose = (hit: FieldHit) => {
      if (hit.value) toggle(hit.field, hit.value.value);
      pick(hit.field);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key in STEP) setAt(clampIndex(at + STEP[e.key], hits.length));
      else if (e.key === "Enter" && hits[at]) choose(hits[at]);
      else return;
      e.preventDefault();
    };
    return (
      <div className="home-pick" onKeyDown={onKey}>
        <label className="home-pick-input">
          <ListFilter className="icon" />
          <input autoFocus aria-label="Filter" placeholder="Filter…" value={text} onChange={(e) => (setText(e.target.value), setAt(0))} />
        </label>
        <div className="home-pick-list" role="listbox" aria-label="Fields">
          {hits.map((hit, i) => {
            const Icon = FIELD_ICON[hit.field];
            return (
              <button key={`${hit.field}:${hit.value?.value ?? ""}`} type="button" role="option" aria-selected={i === at} className="home-pick-item" data-hl={i === at || undefined} onMouseMove={() => setAt(i)} onClick={() => choose(hit)}>
                <span className="home-pick-lead">{hit.value ? <ValueMark field={hit.field} value={hit.value.value} /> : <Icon className="icon" />}</span>
                <span className="home-pick-label">
                  {hit.value ? (
                    <>
                      <span className="home-pick-path">{FIELD_LABEL[hit.field]} ›</span> {hit.value.label}
                    </>
                  ) : (
                    FIELD_LABEL[hit.field]
                  )}
                </span>
                <span className="home-pick-aside">{hit.value ? "" : <ChevronRight className="icon" />}</span>
              </button>
            );
          })}
          {hits.length === 0 && <p className="home-pick-none">No field or value matches.</p>}
        </div>
      </div>
    );
  }
  const chip = chips.find((c) => c.field === field);
  const negate = chip?.negate ?? false;
  const countOf = valueCounts(scope.list, scope.input, field, scope.ctx, negate);
  const q = text.trim().toLowerCase();
  const options = fieldOptions(scope.list, field, scope.ctx).filter((o) => !q || o.label.toLowerCase().includes(q));
  const flip = () => chip && onChips(setNegate(chips, field, !negate));
  const rows = options.length + (chip ? 1 : 0);
  const act = (i: number) => (i < options.length ? toggle(field, options[i].value) : flip());
  const onKey = (e: KeyboardEvent) => {
    if (e.key in STEP) setAt(clampIndex(at + STEP[e.key], rows));
    else if (e.key === "Enter" || (e.key === " " && !text)) act(at);
    else if (e.key === "Backspace" && !text) back();
    else return;
    e.preventDefault();
  };
  return (
    <div className="home-pick" onKeyDown={onKey}>
      <div className="home-pick-head">
        <span className="home-pick-field">{FIELD_LABEL[field]}</span>
        <span className="home-pick-op">{negate ? "is not" : "is"}</span>
      </div>
      <label className="home-pick-input home-pick-narrow">
        <input autoFocus aria-label={`Filter ${FIELD_LABEL[field]}`} placeholder="Type to narrow…" value={text} onChange={(e) => (setText(e.target.value), setAt(0))} />
      </label>
      <div className="home-pick-list" role="listbox" aria-multiselectable aria-label={FIELD_LABEL[field]}>
        {options.map((o: FieldOption, i) => {
          const on = !!chip?.values.includes(o.value);
          return (
            <button key={o.value} type="button" role="option" aria-selected={on} className="home-pick-item home-pick-value" data-hl={i === at || undefined} onMouseMove={() => setAt(i)} onClick={() => toggle(field, o.value)}>
              <span className="home-check" data-on={on || undefined} aria-hidden>
                {on && <Check className="icon" />}
              </span>
              <span className="home-pick-label">
                <ValueMark field={field} value={o.value} />
                {o.label}
              </span>
              <span className="home-pick-count">{countOf(o.value)}</span>
            </button>
          );
        })}
        {options.length === 0 && <p className="home-pick-none">No value matches.</p>}
      </div>
      {chip && (
        <>
          <div className="home-pick-sep" />
          <button type="button" className="home-pick-item home-pick-switch" data-hl={at === options.length || undefined} onMouseMove={() => setAt(options.length)} onClick={flip}>
            <span />
            <span className="home-pick-label">{negate ? "Switch to is" : "Switch to is not"}</span>
            <span />
          </button>
        </>
      )}
    </div>
  );
}

const shownValues = (labels: readonly string[]): string => (labels.length <= 2 ? labels.join(", ") : `${labels.slice(0, 2).join(", ")} +${labels.length - 2}`);

/** One chip, read as a sentence: field, is or is not, values, ×. The field and the values open the values; the verb flips. */
export function FilterChip({ chip, chips, scope, onChips }: { chip: HomeChip; chips: readonly HomeChip[]; scope: FilterScope; onChips: (next: HomeChip[]) => void }) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLSpanElement>(null);
  const labels = chip.values.map((v) => valueLabel(chip.field, v, scope.list, scope.ctx));
  return (
    <span ref={anchor} className="home-chip" data-negate={chip.negate || undefined}>
      <button type="button" className="home-chip-part home-chip-field" onClick={() => setOpen(true)}>
        {FIELD_LABEL[chip.field]}
      </button>
      <button type="button" className="home-chip-part home-chip-op" aria-label={`${FIELD_LABEL[chip.field]} ${chip.negate ? "is not" : "is"}, switch`} onClick={() => onChips(setNegate(chips, chip.field, !chip.negate))}>
        {chip.negate ? "is not" : "is"}
      </button>
      <button type="button" className="home-chip-part home-chip-values" title={labels.join(", ")} onClick={() => setOpen(true)}>
        {shownValues(labels)}
      </button>
      <IconButton label={`Remove the ${FIELD_LABEL[chip.field]} filter`} className="home-chip-part home-chip-x" onClick={() => onChips(removeChip(chips, chip.field))}>
        <X className="icon" />
      </IconButton>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverContent anchor={anchor} className="home-pop home-pop-filter">
          <FilterMenu scope={scope} chips={chips} onChips={onChips} start={chip.field} />
        </PopoverContent>
      </Popover>
    </span>
  );
}
