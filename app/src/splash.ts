import { playIntro } from "./motion/moves";

const BOOT_FADE_MS = 280;

/** The window fades up from the boot mark while the pane's text settles in (motion/moves.ts). */
export function openSplash(): void {
  const boot = document.getElementById("boot");
  if (!boot || boot.dataset.leaving !== undefined) return;
  boot.dataset.leaving = "";
  void playIntro(() => {
    boot.style.transition = `opacity ${BOOT_FADE_MS}ms ease-out`;
    boot.style.opacity = "0";
    window.setTimeout(() => boot.remove(), BOOT_FADE_MS);
  });
}
