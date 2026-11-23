import { useMemo, useState, type KeyboardEvent } from "react";
import { setMetadata } from "./actions";
import { DialogTitle } from "./components/ui";
import { iconOf, useIconNames, useIconSet } from "./iconSet";
import { SpaceAvatar } from "./SpaceAvatar";
import { searchIcons } from "./spaceIcon";
import { useStore } from "./store";

const COLS = 8;
const SHOWN = 96;
const LETTER = null;

/**
 * Picks the icon of a space. Type to narrow, arrows to move, Enter to pick. The first choice is the letter, which is
 * where every space starts.
 */
export function SpaceIconPicker({ worktreeId, close }: { worktreeId: string; close: () => void }) {
  const w = useStore((s) => s.worktrees.find((x) => x.id === worktreeId) ?? null);
  const set = useIconSet();
  const names = useIconNames();
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(0);
  const choices = useMemo<(string | null)[]>(() => {
    const found = searchIcons(names, query, SHOWN);
    return query.trim() ? found : [LETTER, ...found];
  }, [names, query]);
  if (!w) return null;
  const current = w.metadata.icon ?? null;
  const pick = (icon: string | null) => {
    close();
    if (icon !== current) void setMetadata(worktreeId, { icon });
  };
  const keys = (e: KeyboardEvent) => {
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: COLS, ArrowUp: -COLS }[e.key];
    if (step !== undefined) {
      e.preventDefault();
      setAt((i) => Math.min(choices.length - 1, Math.max(0, i + step)));
    } else if (e.key === "Enter" && choices.length) {
      e.preventDefault();
      pick(choices[Math.min(at, choices.length - 1)]);
    }
  };
  return (
    <>
      <DialogTitle>Icon for {w.name}</DialogTitle>
      <input
        autoFocus
        value={query}
        placeholder={set ? `Search ${names.length} icons` : "Loading icons"}
        aria-label="Search icons"
        onChange={(e) => {
          setQuery(e.target.value);
          setAt(0);
        }}
        onKeyDown={keys}
      />
      <div className="icon-grid" role="listbox" aria-label="Icons">
        {choices.map((name, i) => {
          const Icon = iconOf(set, name);
          return (
            <button
              key={name ?? "letter"}
              type="button"
              role="option"
              className="icon-choice"
              aria-selected={name === current}
              data-at={i === at || undefined}
              title={name ?? "Letter"}
              aria-label={name ?? "Letter"}
              onMouseMove={() => setAt(i)}
              onClick={() => pick(name)}
            >
              {name === LETTER ? <SpaceAvatar w={{ id: w.id, name: w.name }} /> : Icon && <Icon aria-hidden />}
            </button>
          );
        })}
        {!choices.length && <p className="icon-none">No icon is called that.</p>}
      </div>
    </>
  );
}
