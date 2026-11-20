import { useLayoutEffect, useState } from "react";
import { FLIP_MOVE } from "./useFlip";

const placeBlock = (block: HTMLElement, active: HTMLElement | null, glides: boolean) => {
  const jumps = !glides || (active && block.style.opacity !== "1");
  if (jumps) block.style.transition = "none";
  block.style.opacity = active ? "1" : "0";
  if (active) {
    block.style.transform = `translate(${active.offsetLeft}px, ${active.offsetTop}px)`;
    block.style.width = `${active.offsetWidth}px`;
    block.style.height = `${active.offsetHeight}px`;
  }
  if (!jumps) return;
  void block.offsetWidth;
  block.style.transition = "";
};

/** The list slide (useFlip) that moves `item` or one of its ancestors, if one runs now. */
const slideOf = (item: HTMLElement, host: HTMLElement): Animation | undefined =>
  host.getAnimations?.({ subtree: true }).find((a) => a.id === FLIP_MOVE && a.effect instanceof KeyframeEffect && a.effect.target instanceof Node && a.effect.target.contains(item));

/** Runs the slide of the selected item on the block too, from the same offset and at the same point, so the two move as one. */
function slideWith(block: HTMLElement, item: HTMLElement, host: HTMLElement): void {
  const slide = slideOf(item, host);
  const from = (slide?.effect as KeyframeEffect | undefined)?.getKeyframes()[0]?.transform;
  if (!slide || typeof from !== "string") return;
  const offset = new DOMMatrixReadOnly(from);
  const to = new DOMMatrixReadOnly(block.style.transform);
  const timing = slide.effect!.getTiming();
  const run = block.animate([{ transform: to.translate(offset.m41, offset.m42).toString() }, { transform: to.toString() }], { duration: timing.duration, easing: timing.easing, id: FLIP_MOVE });
  run.currentTime = slide.currentTime;
}

/**
 * Puts one inverted selection block in the host and moves it to the item that matches `activeSelector`.
 * The host needs a `.glide` child. The block glides when the selection changes. When the layout moves under the
 * same item, such as a group folding above it, the block stays on the item, and slides with it when the list slides it.
 * The returned callback ref follows the host, so a host that mounts after the caller still gets its block.
 */
export function useGlide<T extends HTMLElement>(activeSelector: string): (host: T | null) => void {
  const [host, setHost] = useState<T | null>(null);
  useLayoutEffect(() => {
    const block = host?.querySelector<HTMLElement>(":scope > .glide");
    if (!host || !block) return;
    let shown: HTMLElement | null = null;
    const place = () => {
      const active = host.querySelector<HTMLElement>(activeSelector);
      placeBlock(block, active, active !== shown);
      if (active && active === shown) slideWith(block, active, host);
      shown = active;
    };
    place();
    const ready = requestAnimationFrame(() => (block.dataset.ready = ""));
    const mutations = new MutationObserver(place);
    mutations.observe(host, { subtree: true, childList: true, attributes: true, attributeFilter: ["class", "aria-current", "aria-selected"] });
    const resizes = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
    resizes?.observe(host);
    return () => {
      cancelAnimationFrame(ready);
      mutations.disconnect();
      resizes?.disconnect();
    };
  }, [host, activeSelector]);
  return setHost;
}
