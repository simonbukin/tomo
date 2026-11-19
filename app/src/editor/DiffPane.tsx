import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { onFrame, rpc, rpcParsed } from "../api";
import { Button, SkeletonRows } from "../components/ui";
import type { FileDiff } from "../generated";
import { fileDiffSchema } from "../schemas";
import { failQuietly, useStore } from "../store";
import type { Id } from "../types";
import { openFile } from "./editor";
import { moveHunk, parseDiff, type Hunk } from "./diffModel";

type Load = { kind: "loading" } | { kind: "ready"; diff: FileDiff } | { kind: "failed"; message: string };

/** The diff of one file against HEAD. It reads again when the file changes on disk. */
function useFileDiff(worktreeId: Id, path: string): Load {
  const [load, setLoad] = useState<Load>({ kind: "loading" });
  const [version, setVersion] = useState(0);
  useEffect(
    () =>
      onFrame((f) => {
        if (f.event !== "file_changed") return;
        const d = f.data as { worktree_id: Id; path: string };
        if (d.worktree_id === worktreeId && d.path === path) setVersion((v) => v + 1);
      }),
    [worktreeId, path],
  );
  useEffect(() => {
    let live = true;
    rpcParsed("git_diff", fileDiffSchema, { worktree_id: worktreeId, path })
      .then((diff) => live && setLoad({ kind: "ready", diff }))
      .catch((e: Error) => live && setLoad({ kind: "failed", message: e.message }));
    return () => {
      live = false;
    };
  }, [worktreeId, path, version]);
  return load;
}

function HunkView({ hunk, current }: { hunk: Hunk; current: boolean }) {
  return (
    <div className="diff-hunk" data-current={current || undefined}>
      <div className="diff-hunk-head">@@ {hunk.section} @@</div>
      {hunk.lines.map((l, i) => (
        <div key={i} className="diff-line" data-kind={l.kind}>
          <span className="diff-num">{l.line}</span>
          <span className="diff-text">{l.text || " "}</span>
        </div>
      ))}
    </div>
  );
}

function DiffBody({ load, hunks, current }: { load: Load; hunks: Hunk[]; current: number }) {
  if (load.kind === "loading") return <SkeletonRows count={4} className="compact" label="reading the diff" />;
  if (load.kind === "failed") return <p className="diff-note" role="alert">{load.message}</p>;
  if (load.diff.binary) return <p className="diff-note">A binary file changed. Git has no lines to show.</p>;
  if (hunks.length === 0) return <p className="diff-note">No changes in this file now.</p>;
  return hunks.map((h, i) => <HunkView key={i} hunk={h} current={i === current} />);
}

/**
 * A diff tab: the path, the line counts and Open file in its bar, then the unified diff by hunk. J and K move
 * between hunks.
 */
export function DiffPane({ paneId, active }: { paneId: Id; active: boolean }) {
  const pane = useStore((s) => s.panes[paneId]);
  const worktreeId = pane?.worktree_id ?? "";
  const path = pane?.editor?.path ?? "";
  const load = useFileDiff(worktreeId, path);
  const hunks = useMemo(() => (load.kind === "ready" ? parseDiff(load.diff.diff) : []), [load]);
  const [current, setCurrent] = useState(0);
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (active) scroller.current?.focus({ preventScroll: true });
  }, [active]);
  useEffect(() => setCurrent((c) => Math.min(c, Math.max(0, hunks.length - 1))), [hunks.length]);
  const go = (by: 1 | -1) => {
    const next = moveHunk(hunks.length, current, by);
    setCurrent(next);
    scroller.current?.querySelectorAll(".diff-hunk")[next]?.scrollIntoView({ block: "start", behavior: "smooth" });
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "j" || e.key === "k") {
      e.preventDefault();
      go(e.key === "j" ? 1 : -1);
    }
  };
  const firstLine = hunks[current]?.lines.find((l) => l.kind !== "del")?.line ?? 1;
  const takeFocus = () => !active && rpc("pane_focus", { pane_id: paneId }).catch(failQuietly("pane_focus"));
  return (
    <div className="pane-wrap" data-pane-id={paneId}>
      <div className={`pane pane-editor pane-diff${active ? " pane-active" : ""}`}>
        <div className="file-bar">
          <span className="file-bar-path">{path}</span>
          {load.kind === "ready" && (
            <span className="file-bar-counts">
              <span className="ins">+{load.diff.insertions}</span>
              <span className="del">−{load.diff.deletions}</span>
            </span>
          )}
          <span className="file-bar-actions">
            <Button variant="ghost" size="sm" onClick={() => void openFile(worktreeId, path, { line: firstLine, col: 1 })}>Open file</Button>
          </span>
        </div>
        <div className="diff-body" ref={scroller} tabIndex={0} onKeyDown={onKey} onMouseDown={takeFocus} aria-label={`Diff of ${path}. J and K move between hunks.`}>
          <DiffBody load={load} hunks={hunks} current={current} />
        </div>
      </div>
    </div>
  );
}
