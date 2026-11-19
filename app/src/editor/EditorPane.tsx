import { useEffect, useRef, useState, type CSSProperties } from "react";
import { rpc } from "../api";
import { Button, Tooltip } from "../components/ui";
import { openPaneFileExternally } from "../menus";
import { failQuietly, failToast, useStore } from "../store";
import type { Id } from "../types";
import { DiffPane } from "./DiffPane";
import { editorPaneIds, preloadEditor } from "./editor";
import { FileViewer } from "./FileViewer";
import { absolutePath, fileView } from "./fileView";
import { type EditorDoc } from "./model";
import { externalEditorLabel } from "./openIn";
import { forgetSession, setComparing, useComparing, useEditorDoc } from "./sessions";

const cm = () => import("./cm");
const run = (f: (m: Awaited<ReturnType<typeof cm>>) => void) => () => void cm().then(f).catch(failToast("Editor failed to load"));

/** Mounted for the whole session. A buffer outlives its view, so the buffer of a pane that left the store goes here. */
export function EditorHost() {
  const ids = useStore(editorPaneIds);
  const known = useRef(ids);
  useEffect(() => {
    known.current.filter((id) => !ids.includes(id)).forEach(forgetSession);
    known.current = ids;
  }, [ids]);
  useEffect(() => {
    const t = window.setTimeout(() => void preloadEditor().catch(failQuietly("editor preload")), 1500);
    return () => window.clearTimeout(t);
  }, []);
  return null;
}

/** The state word on the left of the file bar, with the sentence in its tooltip. */
function BarState({ text, tip, tone }: { text: string; tip: string; tone?: "needs" | "failed" }) {
  return (
    <Tooltip content={tip}>
      <span className="file-bar-state" data-tone={tone}>{text}</span>
    </Tooltip>
  );
}

/**
 * The one bar of a file tab, at its top next to line one: what happened on the left, at most three actions on the
 * right, the main one last. "Changed on disk", "Not on disk" and "Keeping your version" share it.
 */
function NoticeBar({ paneId, doc, comparing }: { paneId: Id; doc: EditorDoc; comparing: boolean }) {
  if (doc.notice?.kind === "changed")
    return (
      <div className="file-bar" role="status">
        {comparing ? (
          <>
            <span className="file-bar-title">Compare</span>
            <span className="file-bar-hint">yours, left; on disk, right</span>
          </>
        ) : (
          <BarState text="Changed on disk" tip="The file changed on disk. Your edits are kept until you choose." tone="needs" />
        )}
        <span className="file-bar-actions">
          <Button variant="ghost" size="sm" onClick={run((m) => m.keepMine(paneId))}>Keep mine</Button>
          <Button variant="subtle" size="sm" aria-pressed={comparing} onClick={() => setComparing(paneId, !comparing)}>{comparing ? "Close" : "Compare"}</Button>
          <Button variant="default" size="sm" onClick={run((m) => m.reloadFromDisk(paneId))}>Reload</Button>
        </span>
      </div>
    );
  if (doc.notice?.kind === "deleted")
    return (
      <div className="file-bar" role="status">
        <BarState text="Not on disk" tip="The file is not on disk. Save creates it." tone="needs" />
        <span className="file-bar-actions">
          <Button variant="subtle" size="sm" onClick={run((m) => m.dismiss(paneId))}>Dismiss</Button>
        </span>
      </div>
    );
  if (doc.error && doc.base)
    return (
      <div className="file-bar" role="alert">
        <BarState text="Not saved" tip={doc.error} tone="failed" />
        <span className="file-bar-hint">{doc.error}</span>
        <span className="file-bar-actions">
          <Button variant="default" size="sm" onClick={run((m) => m.retry(paneId))}>Check again</Button>
        </span>
      </div>
    );
  if (doc.overwrite)
    return (
      <div className="file-bar" role="status">
        <BarState text="Keeping your version" tip="Save replaces the file on disk, after it asks." />
      </div>
    );
  return null;
}

export function EditorPane({ paneId, active }: { paneId: Id; active: boolean }) {
  const pane = useStore((s) => s.panes[paneId]);
  if (pane?.editor?.diff) return <DiffPane paneId={paneId} active={active} />;
  return <FilePane paneId={paneId} active={active} />;
}

function FilePane({ paneId, active }: { paneId: Id; active: boolean }) {
  const pane = useStore((s) => s.panes[paneId]);
  const worktree = useStore((s) => s.worktrees.find((w) => w.id === pane?.worktree_id));
  const fontFamily = useStore((s) => s.config?.font_family);
  const fontSize = useStore((s) => s.config?.font_size);
  const externalEditor = useStore((s) => externalEditorLabel(s.config?.editor_command));
  const doc = useEditorDoc(paneId);
  const comparing = useComparing(paneId);
  const hostRef = useRef<HTMLDivElement>(null);
  const compareRef = useRef<HTMLDivElement>(null);
  const [attempt, setAttempt] = useState(0);
  const target = pane?.editor ?? null;
  const path = target?.path ?? "";
  const view = fileView(path);
  const fullPath = absolutePath(worktree?.path ?? "", path);

  useEffect(() => {
    const host = hostRef.current;
    if (!host || !pane || !target || view !== "text") return;
    let live = true;
    let unmount = () => {};
    cm()
      .then((m) => {
        if (live) unmount = m.mount(paneId, host, pane.worktree_id, target);
      })
      .catch(failToast("Editor failed to load"));
    return () => {
      live = false;
      unmount();
    };
  }, [paneId, path, attempt]);

  useEffect(() => {
    const host = compareRef.current;
    if (!comparing || !host) return;
    let live = true;
    let unmount = () => {};
    cm()
      .then((m) => m.mountCompare(paneId, host))
      .then((off) => (live ? (unmount = off) : off()))
      .catch(failToast("Compare failed"));
    return () => {
      live = false;
      unmount();
    };
  }, [comparing, paneId, doc?.notice]);

  const loadError = doc?.error && !doc.base ? doc.error : null;
  const takeFocus = () => !active && rpc("pane_focus", { pane_id: paneId }).catch(failQuietly("pane_focus"));
  const openExternally = () => pane && openPaneFileExternally(pane.worktree_id, path);
  return (
    <div className="pane-wrap" data-pane-id={paneId}>
      <div className={`pane pane-editor${active ? " pane-active" : ""}`}>
        {doc && <NoticeBar paneId={paneId} doc={doc} comparing={comparing} />}
        <div className="editor-body" style={{ "--editor-font": fontFamily, "--editor-size": fontSize ? `${fontSize}px` : undefined } as CSSProperties}>
          <div className="editor-host" ref={hostRef} onMouseDown={takeFocus}>
            {view !== "text" && pane && <FileViewer view={view} worktreeId={pane.worktree_id} stored={path} path={fullPath} editor={externalEditor} onOpenExternally={openExternally} />}
          </div>
          {comparing && (
            <div className="editor-compare">
              <div className="editor-compare-body" ref={compareRef} />
            </div>
          )}
          {loadError && (
            <div className="editor-error" role="alert">
              <p className="editor-error-title">Can't show this file</p>
              <p>{loadError}</p>
              <div className="editor-error-actions">
                <Button size="sm" onClick={() => setAttempt((n) => n + 1)}>Try again</Button>
                {pane && <Button size="sm" variant="default" onClick={openExternally}>Open in {externalEditor}</Button>}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
