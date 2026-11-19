import type { IBufferRange, ILink, Terminal } from "@xterm/xterm";
import { machineOf } from "./spaces";
import { invoke } from "@tauri-apps/api/core";
import { homeDir } from "@tauri-apps/api/path";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { openExternalUrl, openOnMachine } from "./actions";
import { encodeBase64, rpc } from "./api";
import { containsPoint, cssPoint, dropText, dropZoneText, takesDrop } from "./fileDrop";
import { candidatePaths, findLinks, linkTip, type LinkTarget, type TermLink } from "./links";
import type { MenuItem } from "./components/ui";
import { openMenu } from "./contextMenu";
import { openFile, worktreeRelative } from "./editor/editor";
import { isViewable } from "./editor/fileView";
import { externalEditorLabel } from "./editor/openIn";
import {failQuietly, failToast, getState} from "./store";
import { focusTerminal } from "./terminals";
import type { Id, Status } from "./types";

let home: Promise<string | null> | null = null;
const homePath = () => (home ??= homeDir().catch(() => null));

/** The home folder on `machine`, or on this Mac for `null`. Tomo keeps no copy for a machine: a machine can come back at another address. */
const homeOn = (machine: string | null): Promise<string | null> =>
  machine
    ? rpc<Status>("on_machine", { machine, call: { method: "status" } })
        .then((s) => s.home ?? null)
        .catch(() => null)
    : homePath();

/** Runs `paths_exist` on the machine of the pane, because the paths are paths there. */
const pathsExist = (machine: string | null, paths: string[]): Promise<boolean[]> =>
  machine ? rpc<boolean[]>("on_machine", { machine, call: { method: "paths_exist", params: { paths } } }) : rpc<boolean[]>("paths_exist", { paths });

/**
 * The links that can open, with each file path made absolute. A file link stays only when the daemon of the
 * machine of the pane finds one of its candidate paths on disk: from the pane cwd first, then from the worktree root.
 */
async function resolveLinks(links: TermLink[], paneId: Id): Promise<TermLink[]> {
  const pane = getState().panes[paneId];
  if (!pane) return [];
  const machine = machineOf(paneId);
  const root = getState().worktrees.find((w) => w.id === pane.worktree_id)?.path ?? null;
  const tilde = links.some((l) => l.kind === "file" && l.path.startsWith("~/")) ? await homeOn(machine) : null;
  const candidates = links.map((l) => (l.kind === "file" ? candidatePaths(l.path, pane.cwd, root, tilde) : []));
  const paths = [...new Set(candidates.flat())];
  const exists = paths.length ? await pathsExist(machine, paths).catch(() => []) : [];
  const found = new Set(paths.filter((_, i) => exists[i] === true));
  return links.flatMap((link, i): TermLink[] => {
    if (link.kind === "url") return [link];
    const path = candidates[i].find((p) => found.has(p));
    return path ? [{ ...link, path }] : [];
  });
}

type FileLink = Extract<TermLink, { kind: "file" }>;

const openInExternalEditor = (link: FileLink) => rpc("open_location", { path: link.path, line: link.line, col: link.col }).catch(failToast("Could not open the file"));

/**
 * The worktree of the pane when Tomo can show the file: any image, video, or audio file, and a text file
 * inside the worktree. The editor edits files of its worktree only, so other text files open in the external editor.
 */
function tomoWorktree(link: FileLink, paneId: Id): Id | null {
  const pane = getState().panes[paneId];
  const root = getState().worktrees.find((w) => w.id === pane?.worktree_id)?.path;
  return pane && root && (isViewable(link.path) || worktreeRelative(root, link.path) !== null) ? pane.worktree_id : null;
}

function openInPane(link: FileLink, worktreeId: Id): void {
  void openFile(worktreeId, link.path, link.line ? { line: link.line, col: link.col } : null);
}

/** Where `openLink` sends a ⌘-click, for the tip. A folder that opens in Finder reads as the editor here. */
function linkTarget(link: TermLink, paneId: Id): LinkTarget {
  if (link.kind === "url") return { kind: "browser" };
  const editor = externalEditorLabel(getState().config?.editor_command);
  const machine = machineOf(paneId);
  if (tomoWorktree(link, paneId)) return { kind: "tomo" };
  return machine ? { kind: "machine", editor, machine } : { kind: "editor", editor };
}

/**
 * A folder opens in Finder, a file that Tomo can show opens in a pane, and any other file opens in the external
 * editor. In a pane of another machine the path is a path there: Tomo shows the file, or the editor opens it in
 * its remote mode.
 */
async function openLink(link: TermLink, paneId: Id): Promise<void> {
  if (link.kind === "url") return openExternalUrl(link.url);
  const machine = machineOf(paneId);
  if (!machine && (await invoke<boolean>("open_folder", { path: link.path }).catch(() => false))) return;
  const worktreeId = tomoWorktree(link, paneId);
  if (worktreeId) openInPane(link, worktreeId);
  else if (machine) openOnMachine(machine, link.path, link.line);
  else void openInExternalEditor(link);
}

const copy = (text: string) => navigator.clipboard.writeText(text).catch(failToast("Could not copy"));

function linkMenu(link: TermLink, paneId: Id): MenuItem[] {
  if (link.kind === "url") {
    return [
      { label: "open in browser", run: () => openExternalUrl(link.url) },
      { separator: true },
      { label: "copy link", run: () => void copy(link.url) },
    ];
  }
  const worktreeId = tomoWorktree(link, paneId);
  const machine = machineOf(paneId);
  const editor = externalEditorLabel(getState().config?.editor_command);
  const external: MenuItem[] = machine
    ? [{ label: `open in ${editor} on ${machine}`, run: () => openOnMachine(machine, link.path, link.line) }]
    : [
        { label: `open in ${editor}`, run: () => void openInExternalEditor(link) },
        { label: "reveal in finder", run: () => void revealItemInDir(link.path).catch(failToast("Could not reveal the file")) },
      ];
  return [
    ...(worktreeId ? [{ label: "open in Tomo", run: () => openInPane(link, worktreeId) }] : []),
    ...external,
    { separator: true },
    { label: machine ? `copy path on ${machine}` : "copy path", run: () => void copy(link.path) },
  ];
}

/**
 * The dotted underline of a link under a plain hover. xterm draws only a solid underline, and the WebGL
 * renderer draws it on its canvas, so this line is an element over the cells of the link.
 */
function linkHint(term: Terminal): { show: (range: IBufferRange, tip: string | null) => void; hide: () => void } {
  const hint = document.createElement("div");
  hint.className = "term-link-hint";
  const tipEl = document.createElement("div");
  tipEl.className = "term-link-tip";
  return {
    show: (range, tip) => {
      const screen = term.element?.querySelector<HTMLElement>(".xterm-screen");
      if (!screen) return;
      const cell = { width: screen.clientWidth / term.cols, height: screen.clientHeight / term.rows };
      const row = range.start.y - 1 - term.buffer.active.viewportY;
      const left = (range.start.x - 1) * cell.width;
      Object.assign(hint.style, { left: `${left}px`, top: `${row * cell.height}px`, width: `${(range.end.x - range.start.x + 1) * cell.width}px`, height: `${cell.height}px` });
      hint.dataset.solid = tip ? "true" : "false";
      screen.appendChild(hint);
      if (!tip) return tipEl.remove();
      tipEl.textContent = tip;
      Object.assign(tipEl.style, { left: `${left}px`, top: `${(row + 1) * cell.height + 6}px` });
      screen.appendChild(tipEl);
    },
    hide: () => {
      hint.remove();
      tipEl.remove();
    },
  };
}

/**
 * URLs and existing file paths in the terminal. A plain hover draws a dotted underline; Cmd-hover draws a solid one, Cmd-click opens it: a URL
 * in the system browser, a file in an editor pane at its line. Right-click gives a menu. Returns the disposer.
 */
export function registerTerminalLinks(term: Terminal, paneId: Id, host: HTMLElement): () => void {
  let meta = false;
  let shown: ILink[] = [];
  let hovered: { link: TermLink; range: IBufferRange } | null = null;
  const hint = linkHint(term);
  const showHint = () => (hovered ? hint.show(hovered.range, meta ? linkTip(hovered.link, linkTarget(hovered.link, paneId)) : null) : hint.hide());
  const setMeta = (on: boolean) => {
    if (on === meta) return;
    meta = on;
    showHint();
    shown.forEach((l) => {
      if (!l.decorations) return;
      l.decorations.underline = on;
      l.decorations.pointerCursor = on;
    });
  };
  const onKey = (e: KeyboardEvent | MouseEvent) => setMeta(e.metaKey);
  const onBlur = () => setMeta(false);
  const onMenu = (e: MouseEvent) => {
    if (hovered) openMenu(e, linkMenu(hovered.link, paneId), "terminal link");
  };
  window.addEventListener("keydown", onKey);
  window.addEventListener("keyup", onKey);
  window.addEventListener("blur", onBlur);
  host.addEventListener("mousemove", onKey);
  host.addEventListener("contextmenu", onMenu, true);
  const provider = term.registerLinkProvider({
    provideLinks(y, callback) {
      const text = term.buffer.active.getLine(y - 1)?.translateToString(true) ?? "";
      const found = findLinks(text);
      if (!found.length) return callback(undefined);
      void resolveLinks(found, paneId).then((links) => {
        // ponytail: string offsets equal cell columns only without wide characters, and wrapped lines are not joined.
        shown = links.map((link): ILink => {
          const range = { start: { x: link.start + 1, y }, end: { x: link.end, y } };
          return {
            range,
            text: text.slice(link.start, link.end),
            decorations: { underline: meta, pointerCursor: meta },
            activate: (e: MouseEvent) => {
              if (e.metaKey) void openLink(link, paneId);
            },
            hover: () => {
              hovered = { link, range };
              showHint();
            },
            leave: () => {
              hovered = null;
              showHint();
            },
          };
        });
        callback(shown.length ? shown : undefined);
      });
    },
  });
  const scroll = term.onScroll(() => {
    hovered = null;
    showHint();
  });
  return () => {
    provider.dispose();
    scroll.dispose();
    hint.hide();
    window.removeEventListener("keydown", onKey);
    window.removeEventListener("keyup", onKey);
    window.removeEventListener("blur", onBlur);
    host.removeEventListener("mousemove", onKey);
    host.removeEventListener("contextmenu", onMenu, true);
  };
}

/**
 * Types the shell-escaped paths of Finder files dropped on this pane, while it shows and takes keys: `isShown` and
 * `isInert` are read at each drag event. Returns the unlisten function.
 */
export function listenFileDrop(host: HTMLElement, paneId: Id, pane: { isShown: () => boolean; isInert: () => boolean }): () => void {
  let unlisten: (() => void) | null = null;
  let disposed = false;
  let count = 0;
  const zone = document.createElement("div");
  zone.className = "term-drop-zone";
  const over = (position: { x: number; y: number }) =>
    takesDrop({ shown: pane.isShown(), inert: pane.isInert(), over: containsPoint(host.getBoundingClientRect(), cssPoint(position, getState().ui.appearance.zoom)) });
  const showZone = (on: boolean) => {
    if (!on || count === 0) return zone.remove();
    zone.textContent = dropZoneText(count);
    if (!zone.isConnected) host.appendChild(zone);
  };
  try {
    getCurrentWebview()
      .onDragDropEvent(async ({ payload }) => {
        if (payload.type === "enter") count = payload.paths.length;
        if (payload.type === "enter" || payload.type === "over") return showZone(over(payload.position));
        showZone(false);
        if (payload.type !== "drop" || !payload.paths.length) return;
        if (!over(payload.position)) return;
        await rpc("pane_send", { pane_id: paneId, data_base64: encodeBase64(dropText(payload.paths)) }).catch(failQuietly("pane_send"));
        focusTerminal(paneId);
      })
      .then((off) => {
        if (disposed) off();
        else unlisten = off;
      })
      .catch(() => {});
  } catch {}
  return () => {
    disposed = true;
    zone.remove();
    unlisten?.();
  };
}

/**
 * Pastes the clipboard text. With no text but an image, pastes the path of a PNG copy of the image,
 * which Claude Code, Codex, and other agents attach like a dropped file. A shell gets a plain path.
 */
export async function pasteClipboard(term: Pick<Terminal, "paste">): Promise<void> {
  const text = await navigator.clipboard.readText().catch(() => "");
  if (text) return term.paste(text);
  const image = await invoke<string | null>("clipboard_image").catch(() => null);
  if (image) term.paste(dropText([image]));
}
