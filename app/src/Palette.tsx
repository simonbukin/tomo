import { ChevronRight, File, Search, Terminal } from "lucide-react";
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { z } from "zod";
import { rpcParsed } from "./api";
import { Dialog, DialogContent } from "./components/ui";
import { useGlide } from "./glide";
import { playPalette } from "./motion/moves";
import { rankEntries, remembered, type Lead, type PaletteEntry } from "./paletteModel";
import { closedEntries, fileEntries, hitEntry, localGroups, openingGroups } from "./paletteSources";
import { ago } from "./previewModel";
import { ProcessIcon } from "./ProcessIcon";
import { fsEntrySchema } from "./schemas";
import { openHit, useSearch } from "./search";
import { chipFor, CONTENT_MIN, GROUP_LIMIT, groupJump, groupsFor, highlight, PREFIXES, resultCount, rowsOf, SCOPED_LIMIT, scopeTitle, SOURCES, type Group, type Scope } from "./searchModel";
import { SpaceAvatar } from "./SpaceAvatar";
import { StateMark } from "./StateMark";
import { failQuietly, getState, setState, setUi, useStore, type State } from "./store";
import type { FsEntry, Worktree } from "./types";

/** The files of the worktree on screen, newest change first, while the file scope has no query. */
function useWorktreeFiles(open: boolean, worktreeId: string | null): FsEntry[] {
  const [files, setFiles] = useState<FsEntry[]>([]);
  useEffect(() => {
    setFiles([]);
    if (!open || !worktreeId) return;
    let live = true;
    rpcParsed("fs_recent", z.array(fsEntrySchema), { worktree_id: worktreeId, limit: 20_000 })
      .then((f) => live && setFiles(f))
      .catch(failQuietly("fs_recent"));
    return () => {
      live = false;
    };
  }, [open, worktreeId]);
  return files;
}

/** The palette opens as sand (motion/moves.ts) and closes with a short fade. */
function useSandOpen(open: boolean): void {
  useLayoutEffect(() => {
    if (!open) return;
    let stop = () => {};
    const play = () => {
      const popup = document.querySelector<HTMLElement>(".dialog.palette");
      if (!popup) return false;
      stop = playPalette(popup);
      return true;
    };
    const frame = play() ? 0 : requestAnimationFrame(play);
    return () => {
      cancelAnimationFrame(frame);
      stop();
    };
  }, [open]);
}

function Marked({ text, query }: { text: string; query: string }) {
  return (
    <>
      {highlight(text, query).map((part, i) => (part.hit ? <mark key={i}>{part.text}</mark> : <Fragment key={i}>{part.text}</Fragment>))}
    </>
  );
}

/** A space lead in the palette carries only its id and name; its icon comes from the store. */
const spaceLook = (id: string, name: string) => ({ id, name, metadata: getState().worktrees.find((w) => w.id === id)?.metadata });

function LeadMark({ lead, agent }: { lead?: Lead; agent?: PaletteEntry["agent"] }): ReactNode {
  if (agent) return <ProcessIcon agent={agent} size={14} />;
  switch (lead?.kind) {
    case "space":
      return <SpaceAvatar w={spaceLook(lead.id, lead.name)} />;
    case "command":
      return <ChevronRight className="icon" aria-hidden />;
    case "file":
      return <File className="icon" aria-hidden />;
    case "terminal":
      return <Terminal className="icon" aria-hidden />;
    case "icon":
      return lead.icon;
    default:
      return null;
  }
}

const Key = ({ k, children }: { k: string; children?: ReactNode }) => (
  <span className="palette-key">
    <kbd className="kbd">{k}</kbd>
    {children}
  </span>
);

/** The right column: on the highlighted space what Enter and the Right arrow do, else its key, note, age or glyph. */
function Side({ entry, active, inFrame, hints }: { entry: PaletteEntry; active: boolean; inFrame: boolean; hints: boolean }) {
  if (active && hints && entry.run && entry.actions)
    return (
      <span className="palette-side">
        <Key k="↵">open</Key>
        <Key k="→">actions</Key>
      </span>
    );
  return (
    <span className="palette-side">
      {entry.note && <span className="palette-note">{entry.note}</span>}
      {entry.shortcut && <kbd className="kbd">{entry.shortcut}</kbd>}
      {!entry.shortcut && inFrame && active && entry.run && <kbd className="kbd">↵</kbd>}
      {entry.at !== undefined && <span className="palette-age">{ago(entry.at)}</span>}
      {entry.mark && <StateMark mark={entry.mark} />}
      {entry.children && <span className="palette-deeper" aria-label="opens a list">→</span>}
    </span>
  );
}

function PaletteRow({ entry, active, query, inFrame, onHover, onPick }: { entry: PaletteEntry; active: boolean; query: string; inFrame: boolean; onHover: () => void; onPick: () => void }) {
  return (
    <div
      role="option"
      aria-selected={active}
      className={["palette-item", entry.where && "palette-two", active && "palette-active", entry.danger && "palette-danger"].filter(Boolean).join(" ")}
      onMouseMove={active ? undefined : onHover}
      onClick={onPick}
    >
      <span className="palette-lead">
        <LeadMark lead={entry.lead} agent={entry.agent} />
      </span>
      <span className="palette-main">
        <span className={entry.mono ? "palette-label mono" : "palette-label"}>{query ? <Marked text={entry.label} query={query} /> : entry.label}</span>
        {entry.sub && <span className={entry.subMono ? "palette-sub mono" : "palette-sub"}>{entry.sub}</span>}
        {entry.where && <span className="palette-where">{entry.where}</span>}
      </span>
      <Side entry={entry} active={active} inFrame={inFrame} hints={!!query} />
    </div>
  );
}

/** One level of an action list: the item it belongs to, and its entries, built when the level opened. */
interface Frame {
  title: string;
  lead?: Lead;
  entries: PaletteEntry[];
  /** What an empty list says, before any filter. */
  none?: string;
  placeholder?: string;
}

const CLOSED_TITLE = "Closed spaces";

const DAEMON_GROUPS: readonly string[] = SOURCES.all;

const placeholderOf = (scope: Scope): string =>
  scope === "all" ? "Search spaces, commands, files, sessions" : scope === "terminal" ? "Search terminal output" : `Search ${scopeTitle(scope).toLowerCase()}`;

function frameEmpty(frame: Frame, text: string): ReactNode {
  return <p className="palette-empty-line">{text ? `No matches for "${text}"` : (frame.none ?? "Nothing here")}</p>;
}

function emptyText(scope: Scope, text: string, busy: boolean): ReactNode {
  if (scope === "terminal" && text.length < CONTENT_MIN) return <p className="palette-empty-line">Keep typing, terminal search starts at {CONTENT_MIN}</p>;
  if (busy) return null;
  if (!text) return <p className="palette-empty-line">Type to search {scopeTitle(scope).toLowerCase()}</p>;
  return (
    <>
      <p className="palette-empty-line">No matches for "{text}"</p>
      <p className="palette-empty-hint">
        Try <b>&gt;</b> for commands or <b>$</b> to search terminal output.
      </p>
    </>
  );
}

const shownSpace = (s: State | null): Worktree | null => (s?.ui.view === "worktree" ? (s.worktrees.find((w) => w.id === s.ui.activeWorktreeId) ?? null) : null);

/** Tomo's own ranking and list inside the shared Dialog shell. A typed query searches everything, in groups. */
export function Palette() {
  const open = useStore((s) => s.paletteOpen);
  useSandOpen(!!open);
  const live = useStore((s) => (s.paletteOpen ? s : null));
  const lastOpen = useRef(live);
  if (live) lastOpen.current = live;
  const state = live ?? lastOpen.current;
  const recent = useStore((s) => s.ui.paletteRecent);
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState<Scope>("all");
  const [selected, setSelected] = useState<string | null>(null);
  const [stack, setStack] = useState<Frame[]>([]);
  const [expanded, setExpanded] = useState<string[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const glide = useGlide<HTMLDivElement>(".palette-active");

  const here = shownSpace(state);
  const worktreeId = here?.id ?? null;
  const top = stack[stack.length - 1];
  const text = query.trim();
  const searching = !top && (scope !== "all" || text !== "");
  const short = scope === "terminal" && text.length < CONTENT_MIN;
  const hitLimit = scope === "all" ? GROUP_LIMIT : SCOPED_LIMIT;
  const recentFiles = useWorktreeFiles(!!open && !top && scope === "files" && text === "", worktreeId);
  const results = useSearch(!!state && !top, scope, searching && !short ? text : "", worktreeId, hitLimit);

  const groups: Group[] = useMemo(() => {
    if (top) return [{ id: "frame", label: "", entries: rankEntries(top.entries, query, []), more: 0, pending: false }];
    if (!state) return [];
    if (!searching) return openingGroups(state).map((g) => ({ ...g, more: 0, pending: false }));
    if (scope === "files" && !text && here) return [{ id: "files", label: "", entries: fileEntries(here, recentFiles).slice(0, SCOPED_LIMIT), more: 0, pending: false }];
    const toEntry = (hit: Parameters<typeof hitEntry>[1]) => hitEntry(getState(), hit, scope !== "all", () => void openHit(hit, text));
    return groupsFor(localGroups(state, scope), results, text, recent, scope === "all" ? GROUP_LIMIT : SCOPED_LIMIT, toEntry, hitLimit, expanded);
  }, [top, query, state, searching, scope, text, here, recentFiles, results, recent, hitLimit, expanded]);
  const rows = useMemo(() => rowsOf(groups), [groups]);
  const index = Math.max(0, rows.findIndex((r) => r.key === selected));
  const busy = searching && !short && text !== "" && SOURCES[scope].some((source) => !results[source]?.done);
  const count = resultCount(groups);
  const empty = rows.length === 0 ? (top ? frameEmpty(top, text) : emptyText(scope, text, busy)) : null;
  const nothing = searching && rows.length === 0 && !busy && text !== "";

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setScope(open === "files" ? "files" : "all");
    setSelected(null);
    setStack(typeof open === "object" ? [{ title: CLOSED_TITLE, entries: closedEntries(getState(), open.closedOn), none: "No closed spaces. A space closes when its last tab does.", placeholder: "Filter by name, branch or repo" }] : []);
    setExpanded([]);
  }, [open]);

  useEffect(() => {
    setSelected(null);
    setExpanded([]);
  }, [text, scope, stack.length]);

  useEffect(() => {
    listRef.current?.querySelector(".palette-active")?.scrollIntoView?.({ block: "nearest" });
  }, [index]);

  const remember = (key: string) => setUi({ paletteRecent: remembered(getState().ui.paletteRecent, key) });
  const close = () => setState({ paletteOpen: false });
  const push = (frame: Frame) => {
    setStack((s) => [...s, frame]);
    setQuery("");
  };
  const keeps = (group: string) => !top && !DAEMON_GROUPS.includes(group) && group !== "files";
  const choose = (at: number) => {
    const row = rows[at];
    if (!row) return;
    const { entry } = row;
    if (entry.run) {
      close();
      if (keeps(row.group)) remember(entry.key);
      entry.run();
      return;
    }
    if (!entry.children) return;
    if (keeps(row.group)) remember(entry.key);
    push({ title: entry.label, lead: entry.lead, entries: entry.children() });
  };
  const openActions = (at: number): boolean => {
    const entry = rows[at]?.entry;
    const list = entry?.actions ?? entry?.children;
    if (!entry || !list) return false;
    if (keeps(rows[at].group)) remember(entry.key);
    push({ title: entry.label, lead: entry.lead, entries: list() });
    return true;
  };
  const back = () => setStack((s) => s.slice(0, -1));
  const move = (to: number) => setSelected(rows[Math.min(Math.max(0, to), rows.length - 1)]?.key ?? null);
  const showMore = (g: Group) => {
    if (g.scope) {
      setScope(g.scope);
      return;
    }
    setExpanded((e) => [...e, g.id]);
  };

  const onInput = (value: string) => {
    if (!top && scope === "all" && query === "" && value === "?") {
      setState({ paletteOpen: false, shortcutsOpen: true });
      return;
    }
    const next = top ? { scope, text: value } : chipFor(scope, value);
    setScope(next.scope);
    setQuery(next.text);
  };

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    const atEnd = e.currentTarget.selectionStart === query.length;
    if (e.key === "ArrowDown") move(index + 1);
    else if (e.key === "ArrowUp") move(index - 1);
    else if (e.key === "Tab" && groups.length > 1) move(groupJump(rows, index, e.shiftKey ? -1 : 1));
    else if (e.key === "Tab") return e.preventDefault();
    else if (e.key === "Enter") choose(index);
    else if (e.key === "ArrowRight" && atEnd && openActions(index)) return e.preventDefault();
    else if (e.key === "ArrowLeft" && query === "" && top) back();
    else if (e.key === "Backspace" && query === "" && top) back();
    else if (e.key === "Backspace" && query === "" && scope !== "all") setScope("all");
    else return;
    e.preventDefault();
  };

  const frameTitle =
    top &&
    stack.map((f, i) => (
      <span key={i} className="palette-crumb">
        {f.lead?.kind === "space" && <SpaceAvatar w={spaceLook(f.lead.id, f.lead.name)} />}
        <span className="palette-crumb-name">{f.title}</span>
      </span>
    ));
  const chip = !top && scope !== "all" && (
    <span className="palette-scope">
      {scope === "terminal" && <Terminal className="icon" aria-hidden />}
      {scopeTitle(scope)}
    </span>
  );

  return (
    <Dialog open={!!open} onOpenChange={(o) => !o && close()}>
      <DialogContent className="palette" initialFocus={inputRef} aria-label="Command palette">
        <label className="palette-input">
          {frameTitle || chip || <Search className="icon" />}
          <input
            ref={inputRef}
            value={query}
            aria-label="Search commands"
            placeholder={top ? (top.placeholder ?? "Actions") : placeholderOf(scope)}
            onChange={(e) => onInput(e.target.value)}
            onKeyDown={onKey}
            spellCheck={false}
          />
          {busy && <StateMark mark="working" waking title="Searching" className="palette-busy" />}
        </label>
        <div
          className="palette-list"
          role="listbox"
          ref={(el) => {
            listRef.current = el;
            glide(el);
          }}
        >
          <div className="glide" aria-hidden />
          {groups.map((g) => (
            <Fragment key={g.id}>
              {g.label && (scope === "all" || !searching) && (
                <div className="palette-group" role="presentation">
                  <span>{g.label}</span>
                  {g.more > 0 && (
                    <button type="button" className="palette-more" onClick={() => showMore(g)}>
                      +{g.more} more
                    </button>
                  )}
                </div>
              )}
              {g.entries.map((entry) => {
                const at = rows.findIndex((r) => r.key === entry.key);
                return <PaletteRow key={entry.key} entry={entry} active={at === index} query={searching || top ? text : ""} inFrame={!!top} onHover={() => setSelected(entry.key)} onPick={() => choose(at)} />;
              })}
            </Fragment>
          ))}
          {empty && <div className="palette-empty">{empty}</div>}
        </div>
        {!(nothing && scope === "all") && <Footer top={!!top} searching={searching} scope={scope} count={count} text={text} />}
      </DialogContent>
    </Dialog>
  );
}

function Footer({ top, searching, scope, count, text }: { top: boolean; searching: boolean; scope: Scope; count: number; text: string }) {
  const results = count > 0 && <span className="palette-count">{count === 1 ? "1 result" : `${count} results`}</span>;
  if (top)
    return (
      <div className="palette-foot">
        <span>
          <b>←</b>back
        </span>
        <span>
          <b>esc</b>close
        </span>
      </div>
    );
  if (!searching)
    return (
      <div className="palette-foot" aria-label="Search prefixes">
        {PREFIXES.map((p) => (
          <span key={p.prefix}>
            <b>{p.prefix}</b>
            {p.label}
          </span>
        ))}
        <span className="palette-foot-end">
          <b>?</b>shortcuts
        </span>
      </div>
    );
  if (scope !== "all")
    return (
      <div className="palette-foot">
        <span>Backspace on an empty query leaves the scope</span>
        {text && results}
      </div>
    );
  return (
    <div className="palette-foot">
      <span>
        <b>↑↓</b>move
      </span>
      <span>
        <b>tab</b>next group
      </span>
      <span>
        <b>→</b>actions
      </span>
      {results}
    </div>
  );
}
