import { useEffect } from "react";
import { activeTab, getState, subscribe, type State } from "../store";
import { copyOf, flat, nextFrame, settledScreen, spaceRowCentre, tabCentre, terminalBackground, visibleScreen, wait, waitForScreen } from "./capture";
import { MOVE_MS, moveFor, type Move, type Scene } from "./movePlan";
import { rasterize } from "./rasterize";
import { createSandLayer, motionReduced, type Rect } from "./sandLayer";

const CLOSING_FRESH_MS = 3000;
const INTRO_WAIT_MS = 400;
const INTRO_QUIET_MS = 160;
const INTRO_MS = 720;
const PALETTE_MS = 440;

const layer = createSandLayer();
let closing: { readonly id: string; readonly at: number } | null = null;

/** Says that the person closed this space, so the pane that leaves next drains into its row. */
export function noteClosingSpace(worktreeId: string): void {
  closing = { id: worktreeId, at: performance.now() };
}

const closingSpace = (): string | null => (closing && performance.now() - closing.at < CLOSING_FRESH_MS ? closing.id : null);

const sceneOf = (s: State): Scene => {
  const worktreeId = s.ui.view === "worktree" ? s.ui.activeWorktreeId : null;
  return { view: s.ui.view, worktreeId, tabId: activeTab(s, worktreeId)?.id ?? null, tabIds: worktreeId ? (s.tabs[worktreeId] ?? []).map((t) => t.id) : [] };
};

const sameScene = (a: Scene | null, b: Scene) => !!a && a.view === b.view && a.worktreeId === b.worktreeId && a.tabId === b.tabId && a.tabIds.join() === b.tabIds.join();

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * Where a move starts. A switch opens from the edge of the pane next to what was clicked: the top edge under the tab,
 * the left edge beside the row. A close drains into the spot of the tab or the row it closed.
 */
function originOf(move: Move, region: Rect): { x: number; y: number } {
  const top = { x: region.left + region.width / 2, y: region.top };
  switch (move.kind) {
    case "switchTab": {
      const tab = move.toId ? tabCentre(move.toId) : null;
      return tab ? { x: clamp(tab.x, region.left, region.left + region.width), y: region.top } : top;
    }
    case "switchSpace": {
      const row = move.toId ? spaceRowCentre(move.toId) : null;
      return row ? { x: region.left, y: clamp(row.y, region.top, region.top + region.height) } : { x: region.left, y: region.top + region.height / 2 };
    }
    case "closeTab":
      return tabCentre(move.fromId) ?? top;
    case "closeSpace":
      return spaceRowCentre(move.fromId) ?? { x: region.left, y: region.top + region.height / 2 };
  }
}

/** Runs before React draws the change, so the old pane is still on screen to be read. */
function start(move: Move): void {
  const screen = visibleScreen();
  if (!screen || motionReduced()) return layer.stop();
  const region = screen.rect;
  const from = layer.snapshot(region) ?? copyOf(screen.canvas);
  const closes = move.kind === "closeTab" || move.kind === "closeSpace";
  void layer.play({ region, from, to: () => settledScreen(), motion: closes ? "drain" : "drift", front: "iris", origin: originOf(move, region), ms: MOVE_MS[move.kind] });
}

/** Plays the move that each change of the pane gets: see movePlan.ts. */
export function useMoves(): void {
  useEffect(() => {
    let last: Scene | null = null;
    return subscribe(() => {
      const s = getState();
      if (!s.loaded) return;
      const next = sceneOf(s);
      if (sameScene(last, next)) return;
      const move = moveFor(last, next, closingSpace());
      last = next;
      if (move) start(move);
    });
  }, []);
}

/**
 * The first look at the window. The pane on screen is covered in its own background while `reveal` fades the boot
 * mark away, then its text settles in along the aperture of the old ASCII opening.
 */
export async function playIntro(reveal: () => void): Promise<void> {
  if (motionReduced()) return reveal();
  const screen = await waitForScreen(INTRO_WAIT_MS);
  if (!screen) return reveal();
  const { rect } = screen;
  const from = flat(screen.canvas.width, screen.canvas.height, terminalBackground(screen.canvas));
  const played = layer.play({
    region: rect,
    from,
    to: () => wait(INTRO_QUIET_MS).then(() => settledScreen(1)),
    motion: "settle",
    front: "aperture",
    origin: { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 },
    ms: INTRO_MS,
  });
  reveal();
  await played;
}


/** Shows an element that sand kept hidden, at once: its own fade would show it twice. */
const reveal = (el: HTMLElement) => {
  el.style.transition = "none";
  delete el.dataset.sand;
  void el.offsetWidth;
  el.style.removeProperty("transition");
};

/**
 * The palette opens as sand: the window dims on its own, and the palette streams out of its search field. It is
 * hidden while the grains fly and shows itself on the last frame. The returned function stops it, when it still plays.
 */
export function playPalette(popup: HTMLElement): () => void {
  const r = popup.getBoundingClientRect();
  const region = { left: r.left, top: r.top, width: r.width, height: r.height };
  const stop = () => layer.stopOver(region);
  if (motionReduced()) return stop;
  const field = popup.querySelector(".palette-input input")?.getBoundingClientRect();
  popup.dataset.sand = "";
  void layer
    .play({
      region,
      from: null,
      to: async () => {
        await nextFrame();
        return rasterize(popup);
      },
      motion: "drift",
      front: "iris",
      origin: field ? { x: field.left + 8, y: field.top + field.height / 2 } : { x: r.left + r.width / 2, y: r.top + 24 },
      ms: PALETTE_MS,
      onArrive: () => reveal(popup),
    })
    .finally(() => reveal(popup));
  return stop;
}
