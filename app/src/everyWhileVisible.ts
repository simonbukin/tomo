/**
 * Runs `load` now, then every `ms` while the window shows. A hidden window asks for nothing, and `load` runs again
 * the moment it shows, so what it shows is never older than when it was hidden. Returns the stop function.
 */
export function everyWhileVisible(load: () => void, ms: number): () => void {
  let timer: number | undefined;
  const resume = () => {
    window.clearInterval(timer);
    timer = document.hidden ? undefined : window.setInterval(load, ms);
  };
  const onVisibility = () => {
    if (!document.hidden) load();
    resume();
  };
  load();
  resume();
  document.addEventListener("visibilitychange", onVisibility);
  return () => {
    window.clearInterval(timer);
    document.removeEventListener("visibilitychange", onVisibility);
  };
}
