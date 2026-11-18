import { machineOf } from "./spaces";
import { ProcessIcon } from "./ProcessIcon";
import { ChevronRight, Search } from "lucide-react";
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { playMask } from "./glyphMaskPlay";
import { z } from "zod";
import { rpcParsed } from "./api";
import { fsEntrySchema } from "./schemas";
import { Dialog, DialogContent } from "./components/ui";
import { rankEntries, remembered, type PaletteEntry } from "./paletteModel";
import { ago } from "./previewModel";
import { openHit, useSearch } from "./search";
import { CONTENT_MIN, GROUP_LIMIT, groupJump, groupsFor, highlight, parseQuery, prefixOf, PREFIXES, rowsOf, SCOPED_LIMIT, SOURCES, type Group, type Row } from "./searchModel";
import { failQuietly, getState, setState, setUi, useStore, type State } from "./store";
import type { FsEntry } from "./types";
import type { SearchHit } from "./generated";
import { FILES_KEY, fileEntries, localGroups, paletteEntries } from "./paletteSources";

/** The files of the worktree on screen, newest change first, while the palette shows the file list. */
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

function hitEntry(s: State, hit: SearchHit, text: string): PaletteEntry {
  const name = s.worktrees.find((w) => w.id === hit.worktree_id)?.name;
  const machine = hit.worktree_id ? machineOf(hit.worktree_id) : null;
  const where = machine ? `${name ?? "?"} · ${machine}` : name;
  return { key: hit.key, label: hit.label, snippet: hit.snippet ?? undefined, where, at: hit.at_ms ?? undefined, run: () => void openHit(hit, text) };
}

function Marked({ text, query }: { text: string; query: string }) {
  return (
    <>
      {highlight(text, query).map((part, i) => (part.hit ? <mark key={i}>{part.text}</mark> : <Fragment key={i}>{part.text}</Fragment>))}
    </>
  );
}

const moreLabel = (g: Group) => `+${g.more} more in ${PREFIXES.find((p) => p.scope === g.scope)?.label ?? g.label.toLowerCase()}`;

interface Frame {
  entry: PaletteEntry;
}

/** Tomo's own ranking and list inside the shared Dialog shell. A typed query searches everything, in groups. */
export function Palette() {
  const open = useStore((s) => s.paletteOpen);
  useLayoutEffect(() => {
    const mask = () => {
      const popup = document.querySelector<HTMLElement>(".dialog.palette");
      if (!popup) return false;
      playMask(popup, { style: "iris", mode: open ? "reveal" : "close", ms: open ? 340 : 240 });
      return true;
    };
    if (mask()) return;
    const frame = requestAnimationFrame(mask);
    return () => cancelAnimationFrame(frame);
  }, [!!open]);
  const live = useStore((s) => (s.paletteOpen ? s : null));
  const lastOpen = useRef(live);
  if (live) lastOpen.current = live;
  const state = live ?? lastOpen.current;
  const recent = useStore((s) => s.ui.paletteRecent);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [stack, setStack] = useState<Frame[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const worktreeId = state?.ui.view === "worktree" ? state.ui.activeWorktreeId : null;
  const top = stack[stack.length - 1];
  const files = useWorktreeFiles(!!open && top?.entry.key === FILES_KEY, worktreeId);
  const filesEntry: PaletteEntry | null = useMemo(
    () => (worktreeId ? { key: FILES_KEY, label: "open file", children: () => fileEntries(worktreeId, files) } : null),
    [worktreeId, files],
  );
  const { scope, text } = parseQuery(query);
  const searching = !top && (scope !== "all" || text !== "");
  const short = scope === "terminal" && text.length < CONTENT_MIN;
  const hitLimit = scope === "all" ? GROUP_LIMIT + 3 : SCOPED_LIMIT;
  const results = useSearch(!!state && !top, scope, searching && !short ? text : "", worktreeId, hitLimit);
  const local = useMemo(() => (state && searching ? localGroups(state, scope) : []), [state, searching, scope]);
  const entries = useMemo(
    () => (top ? ((top.entry.key === FILES_KEY && filesEntry ? filesEntry : top.entry).children?.() ?? []) : state && !searching ? paletteEntries(state) : []),
    [top, state, searching, filesEntry],
  );
  const groups: Group[] = useMemo(
    () =>
      searching
        ? groupsFor(local, results, text, recent, scope === "all" ? GROUP_LIMIT : SCOPED_LIMIT, (hit) => hitEntry(getState(), hit, text), hitLimit)
        : [{ id: "list", label: "", entries: rankEntries(entries, query, top ? [] : recent).slice(0, 60), more: 0, pending: false }],
    [searching, local, results, text, recent, scope, entries, query, top, hitLimit],
  );
  const rows = useMemo(() => rowsOf(groups), [groups]);
  const index = Math.max(0, rows.findIndex((r) => r.key === selected));
  const active = rows[index];
  const waiting = searching && scope !== "all" && (short || text === "");

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setSelected(null);
    setStack(open === "files" && filesEntry ? [{ entry: filesEntry }] : []);
  }, [open]);

  useEffect(() => setSelected(null), [query, stack.length]);

  useEffect(() => {
    listRef.current?.querySelector(".palette-active")?.scrollIntoView?.({ block: "nearest" });
  }, [index]);

  const remember = (key: string) => setUi({ paletteRecent: remembered(getState().ui.paletteRecent, key) });
  const close = () => setState({ paletteOpen: false });
  const run = (entry: PaletteEntry, keep: boolean) => {
    close();
    if (keep) remember(entry.key);
    entry.run?.();
  };
  const choose = (row: Row | undefined, direct = false) => {
    if (!row) return;
    if (row.kind === "more") return setQuery(`${prefixOf(row.group.scope ?? "all")}${text}`);
    const entry = row.entry;
    const keep = !(SOURCES.all as readonly string[]).includes(row.group);
    if (!entry.children) return run(entry, keep);
    const first = direct ? entry.children()[0] : undefined;
    if (first?.run) return run(first, keep);
    if (!top) remember(entry.key);
    setStack((s) => [...s, { entry }]);
    setQuery("");
  };
  const move = (to: number) => setSelected(rows[Math.min(Math.max(0, to), rows.length - 1)]?.key ?? null);

  return (
    <Dialog open={!!open} onOpenChange={(o) => !o && close()}>
      <DialogContent className="palette" initialFocus={inputRef} aria-label="Command palette">
        <label className="palette-input">
          <Search className="icon" />
          {stack.map((f) => (
            <span key={f.entry.key} className="palette-crumb">
              {f.entry.label}
            </span>
          ))}
          <input
            ref={inputRef}
            value={query}
            aria-label="Search commands"
            placeholder={top?.entry.key === FILES_KEY ? "file name or path" : top ? `actions for ${top.entry.label}` : "search commands, worktrees, files, sessions, terminals"}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") move(index + 1);
              else if (e.key === "ArrowUp") move(index - 1);
              else if (e.key === "Tab" && searching) move(groupJump(rows, index, e.shiftKey ? -1 : 1));
              else if (e.key === "Enter") choose(active, e.metaKey);
              else if (e.key === "Backspace" && query === "" && stack.length > 0) setStack((s) => s.slice(0, -1));
              else return;
              e.preventDefault();
            }}
          />
        </label>
        <div className="palette-list" role="listbox" ref={listRef}>
          {groups.map((g) => (
            <Fragment key={g.id}>
              {g.label && (
                <div className="palette-group" role="presentation">
                  <span>{g.label}</span>
                  <span className="palette-group-count">{g.pending ? "searching…" : g.more > 0 && !g.scope ? `+${g.more}` : ""}</span>
                </div>
              )}
              {g.entries.map((it) => {
                const on = active?.key === it.key;
                const side = [it.where, it.at ? ago(it.at) : null].filter(Boolean).join(" · ");
                return (
                  <div
                    key={it.key}
                    role="option"
                    aria-selected={on}
                    className={`palette-item${it.snippet ? " palette-hit" : ""}${on ? " palette-active" : ""}`}
                    onMouseEnter={() => setSelected(it.key)}
                    onClick={() => choose(rows.find((r) => r.key === it.key))}
                  >
                    {it.agent && <ProcessIcon agent={it.agent} size={12} className="palette-icon" />}
                    <span className="palette-label">{searching ? <Marked text={it.label} query={text} /> : it.label}</span>
                    <span className="palette-side">
                      {(side || it.hint) && <span className="palette-hint">{side || it.hint}</span>}
                      {it.shortcut && <kbd className="kbd">{it.shortcut}</kbd>}
                      {it.children && <ChevronRight className="palette-chevron" aria-label="has actions" />}
                    </span>
                    {it.snippet && (
                      <span className="palette-snippet">
                        <Marked text={it.snippet} query={text} />
                      </span>
                    )}
                  </div>
                );
              })}
              {g.more > 0 && g.scope && (
                <div
                  role="option"
                  aria-selected={active?.key === `more:${g.id}`}
                  className={`palette-item palette-more${active?.key === `more:${g.id}` ? " palette-active" : ""}`}
                  onMouseEnter={() => setSelected(`more:${g.id}`)}
                  onClick={() => choose(rows.find((r) => r.key === `more:${g.id}`))}
                >
                  <span className="palette-label">{moreLabel(g)}</span>
                  <span className="palette-side">
                    <kbd className="kbd">{prefixOf(g.scope)}</kbd>
                  </span>
                </div>
              )}
            </Fragment>
          ))}
          {rows.length === 0 && <div className="palette-item muted">{waiting ? (text ? `type ${CONTENT_MIN} or more characters` : `type to search ${PREFIXES.find((p) => p.scope === scope)?.label}`) : groups.some((g) => g.pending) ? "searching…" : "no matches"}</div>}
        </div>
        <div className="palette-foot">
          <span>↑↓ move</span>
          {searching && <span>⇥ group</span>}
          <span>↩ {active?.kind === "entry" && active.entry.children ? "actions" : "run"}</span>
          {active?.kind === "entry" && active.entry.children && <span>⌘↩ open</span>}
          {stack.length > 0 && <span>⌫ back</span>}
          {!top && !searching && (
            <span className="palette-prefixes" aria-label="Search prefixes">
              {PREFIXES.map((p) => (
                <span key={p.prefix}>
                  <b>{p.prefix}</b> {p.label}
                </span>
              ))}
            </span>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
