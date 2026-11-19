import { useEffect, useState } from "react";
import { onFrame } from "../api";
import { Button } from "../components/ui";
import type { Id } from "../types";
import { fileUrl, type FileView } from "./fileView";

function useFileVersion(worktreeId: Id, stored: string): number {
  const [version, setVersion] = useState(0);
  useEffect(
    () =>
      onFrame((f) => {
        if (f.event !== "file_changed") return;
        const { worktree_id, path } = f.data as { worktree_id: Id; path: string };
        if (worktree_id === worktreeId && path === stored) setVersion((v) => v + 1);
      }),
    [worktreeId, stored],
  );
  return version;
}

type Fit = "fit" | "actual";

/** An image on a checkerboard, so transparency shows. Fit and Actual size sit at the foot, with the pixel size beside them. */
function ImageView({ src, name, onError }: { src: string; name: string; onError: () => void }) {
  const [fit, setFit] = useState<Fit>("fit");
  const [size, setSize] = useState<string | null>(null);
  return (
    <div className="viewer viewer-image" data-fit={fit}>
      <div className="viewer-canvas">
        <img src={src} alt={name} draggable={false} onError={onError} onLoad={(e) => setSize(`${e.currentTarget.naturalWidth} × ${e.currentTarget.naturalHeight}`)} />
      </div>
      <div className="viewer-controls">
        <Button size="sm" variant={fit === "fit" ? "subtle" : "ghost"} aria-pressed={fit === "fit"} onClick={() => setFit("fit")}>Fit</Button>
        <Button size="sm" variant={fit === "actual" ? "subtle" : "ghost"} aria-pressed={fit === "actual"} onClick={() => setFit("actual")}>Actual size</Button>
        {size && <span className="viewer-size">{size}</span>}
      </div>
    </div>
  );
}

/** Shows an image, a video, or an audio file that the webview reads through the `tomo-file` scheme. */
export function FileViewer({ view, worktreeId, stored, path, editor, onOpenExternally }: { view: Exclude<FileView, "text">; worktreeId: Id; stored: string; path: string; editor: string; onOpenExternally: () => void }) {
  const version = useFileVersion(worktreeId, stored);
  const [failed, setFailed] = useState(false);
  const src = fileUrl(path, version);
  const name = path.split("/").pop() ?? path;
  useEffect(() => setFailed(false), [src]);
  if (failed)
    return (
      <div className="editor-error" role="alert">
        <p className="editor-error-title">Can't show this file</p>
        <p>{name} is gone, or macOS cannot play its format.</p>
        <div className="editor-error-actions">
          <Button size="sm" variant="default" onClick={onOpenExternally}>Open in {editor}</Button>
        </div>
      </div>
    );
  const fail = () => setFailed(true);
  if (view === "image") return <ImageView src={src} name={name} onError={fail} />;
  if (view === "video") return <div className="viewer"><video key={src} src={src} controls preload="metadata" onError={fail} /></div>;
  return <div className="viewer"><audio key={src} src={src} controls preload="metadata" onError={fail} /></div>;
}
