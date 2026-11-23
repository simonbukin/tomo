import { Fragment, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { setMetadata } from "./actions";
import { useGlide } from "./glide";
import { iconOf, useIconNames, useIconSet } from "./iconSet";
import { SpaceAvatar } from "./SpaceAvatar";
import { FIRST_ICONS, searchIcons } from "./spaceIcon";
import { avatarLetter } from "./spaces";
import { useStore } from "./store";

const COLS = 10;
const SHOWN = 120;
const LETTER = null;

/**
 * Picks the icon of a space, in the palette's own shape: a search row, a grid that the selection block glides over,
 * and a foot row with the keys. The tile at the start of the search row shows the space with the choice under the
 * pointer, before it is picked. The letter, where every space starts, is the first choice.
 */
export function SpaceIconPicker({ worktreeId, close }: { worktreeId: string; close: () => void }) {
  const w = useStore((s) => s.worktrees.find((x) => x.id === worktreeId) ?? null);
  const set = useIconSet();
  const names = useIconNames();
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(0);
  const glide = useGlide<HTMLDivElement>(".icon-at");
  const list = useRef<HTMLDivElement | null>(null);
  const choices = useMemo<(string | null)[]>(() => {
    const found = searchIcons(names, query, SHOWN);
    return query.trim() ? found : [LETTER, ...found];
  }, [names, query]);
  const index = Math.min(at, Math.max(0, choices.length - 1));
  const hovered = choices.length ? choices[index] : undefined;

  useLayoutEffect(() => {
    list.current?.querySelector(".icon-at")?.scrollIntoView({ block: "nearest" });
  }, [index, choices]);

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
      setAt(Math.min(choices.length - 1, Math.max(0, index + step)));
    } else if (e.key === "Enter" && hovered !== undefined) {
      e.preventDefault();
      pick(hovered);
    }
  };
  const label = query.trim() ? (choices.length >= SHOWN ? `First ${SHOWN} matches` : choices.length === 1 ? "1 match" : `${choices.length} matches`) : "Suggested";

  return (
    <>
      <label className="icon-search">
        <span className="icon-preview" aria-hidden>
          <SpaceAvatar w={{ id: w.id, name: w.name, metadata: { icon: hovered === undefined ? current : hovered } }} />
        </span>
        <input
          autoFocus
          value={query}
          spellCheck={false}
          placeholder={set ? `Search ${names.length} icons for ${w.name}` : "Loading icons"}
          aria-label={`Icon for ${w.name}`}
          onChange={(e) => {
            setQuery(e.target.value);
            setAt(0);
          }}
          onKeyDown={keys}
        />
      </label>
      <div className="icon-list" ref={list}>
        <div className="icon-group">
          <span>{label}</span>
          {!query.trim() && <span>type to search all</span>}
        </div>
        <div className="icon-grid" role="listbox" aria-label="Icons" ref={glide}>
          <div className="glide" aria-hidden />
          {choices.map((name, i) => {
            const Icon = iconOf(set, name);
            const rest = !query.trim() && i === FIRST_ICONS.length + 1;
            return (
              <Fragment key={name ?? "letter"}>
                {rest && <div className="icon-group icon-group-row">All icons</div>}
              <button
                type="button"
                role="option"
                tabIndex={-1}
                className={i === index ? "icon-choice icon-at" : "icon-choice"}
                aria-selected={i === index}
                data-current={name === current || undefined}
                title={name ?? "Letter"}
                aria-label={name ?? "Letter"}
                onMouseMove={() => i !== index && setAt(i)}
                onClick={() => pick(name)}
              >
                {name === LETTER ? <span className="icon-letter">{avatarLetter(w.name)}</span> : Icon && <Icon aria-hidden />}
              </button>
              </Fragment>
            );
          })}
        </div>
        {!choices.length && <p className="icon-none">No icon is called “{query.trim()}”.</p>}
      </div>
      <div className="icon-foot">
        <span className="icon-foot-name">{hovered === undefined ? "" : (hovered ?? "letter, the default")}</span>
        <span>
          <b>←→↑↓</b>move
        </span>
        <span>
          <b>↵</b>pick
        </span>
        <span>
          <b>esc</b>close
        </span>
      </div>
    </>
  );
}
