import { useEffect, useMemo, useRef, useState } from "react";
import { onFrame, rpc } from "./api";
import { focusPane, openWorktree, spawnAgent } from "./actions";
import { openFile } from "./editor/editor";
import { DEBOUNCE_MS, LOCAL, mergeOrigins, pendingFor, sameSpan, SOURCES, type ByOrigin, type Results, type Scope } from "./searchModel";
import { failQuietly, getState, setUi } from "./store";
import { findInTerminal, getTerminal } from "./terminals";
import type { SearchHit, SearchSource } from "./generated";
import type { Id } from "./types";

interface SearchFrame {
  query_id: number;
  source: SearchSource;
  hits: SearchHit[];
  total: number;
  done: boolean;
  machine: string | null;
}

/**
 * The daemon results of the query on screen, from this Mac and from every machine that the daemon searched. It
 * sends `search` when the person stops to type, keeps only the frames of the newest query, and sends an empty query
 * when the palette opens (to fill the daemon caches) and when it closes (to cancel).
 */
export function useSearch(open: boolean, scope: Scope, text: string, worktreeId: Id | null, limit: number): Results {
  const [byOrigin, setByOrigin] = useState<ByOrigin>({});
  const [origins, setOrigins] = useState<string[]>([LOCAL]);
  const queryId = useRef(0);

  useEffect(
    () =>
      onFrame((f) => {
        if (f.event !== "search_results") return;
        const d = f.data as SearchFrame;
        if (d.query_id !== queryId.current) return;
        const origin = d.machine ?? LOCAL;
        setByOrigin((b) => ({ ...b, [origin]: { ...b[origin], [d.source]: { hits: d.hits, total: d.total, done: d.done } } }));
        setOrigins((o) => (o.includes(origin) ? o : [...o, origin]));
      }),
    [],
  );

  useEffect(() => {
    const sources = SOURCES[scope];
    const query = open && sources.length > 0 ? text : "";
    const id = queryId.current + 1;
    queryId.current = id;
    setByOrigin((b) => (query ? Object.fromEntries(Object.entries(b).map(([o, r]) => [o, pendingFor(r, sources)])) : {}));
    const failed = (e: unknown) => {
      failQuietly("search")(e);
      if (queryId.current === id) setByOrigin({ [LOCAL]: Object.fromEntries(sources.map((s) => [s, { hits: [], total: 0, done: true }])) });
    };
    const send = () =>
      void rpc<{ machines?: string[] } | null>("search", { query_id: id, query, sources, limit, worktree_id: worktreeId })
        .then((answer) => queryId.current === id && setOrigins([LOCAL, ...(answer?.machines ?? [])]))
        .catch(failed);
    if (!query) {
      if (open || id > 1) send();
      return;
    }
    const timer = window.setTimeout(send, DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [open, scope, text, worktreeId, limit]);

  return useMemo(() => mergeOrigins(byOrigin, origins), [byOrigin, origins]);
}

async function revealPane(paneId: Id): Promise<boolean> {
  const pane = getState().panes[paneId];
  if (!pane) return false;
  const ui = getState().ui;
  if (ui.view !== "worktree" || ui.activeWorktreeId !== pane.worktree_id) await openWorktree(pane.worktree_id);
  await focusPane(paneId);
  return true;
}

const FIND_WAITS_MS = [120, 400, 1000];
const FOUND_SHOWN_MS = 1600;

/**
 * A terminal that was not on screen mounts and replays its scrollback first, so the find tries a few times. The
 * found line stays selected for a moment, then the selection goes, so a click in the pane does not copy it. A
 * selection made in that moment stays.
 */
async function findSoon(paneId: Id, text: string): Promise<void> {
  for (const wait of FIND_WAITS_MS) {
    await new Promise((r) => window.setTimeout(r, wait));
    if (await findInTerminal(paneId, text)) {
      const term = getTerminal(paneId)?.term;
      const found = term?.getSelectionPosition();
      window.setTimeout(() => {
        if (term && getTerminal(paneId)?.term === term && sameSpan(term.getSelectionPosition(), found)) term.clearSelection();
      }, FOUND_SHOWN_MS);
      return;
    }
  }
}

export async function openHit(hit: SearchHit, text: string): Promise<void> {
  const t = hit.target;
  switch (t.kind) {
    case "file":
      await openFile(t.worktree_id, t.path, t.line ? { line: t.line, col: null } : null);
      return;
    case "pane":
      if (await revealPane(t.pane_id)) await findSoon(t.pane_id, text);
      return;
    case "session":
      if (t.pane_id && (await revealPane(t.pane_id))) return;
      await spawnAgent(t.agent, t.worktree_id, { resume: t.session_id });
      return;
    case "activity":
      if (t.pane_id && (await revealPane(t.pane_id))) return;
      if (t.worktree_id) return openWorktree(t.worktree_id);
      setUi({ view: "home" });
  }
}
