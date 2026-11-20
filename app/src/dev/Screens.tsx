import { useEffect, useState } from "react";
import { getState, setState, type Dialog, type State } from "../store";
import { applyTheme, resolveTheme, type Look } from "../theme";
import { SETTINGS_SECTIONS, type SettingsSection } from "../settingsModel";
import type { Config, ThemeFile } from "../types";
import { CLAUDE_OUT, WindowLab } from "./WindowLab";

const THEME_CSS = import.meta.glob<string>("../../../crates/tomod/themes/*.css", { query: "?raw", import: "default", eager: true });

const themeFile = (path: string, css: string): ThemeFile => {
  const name = path.split("/").pop()!.replace(/\.css$/, "");
  const head = css.split("\n")[0];
  const label = /label:\s*([^·*]+?)\s*(?:·|\*\/|$)/.exec(head)?.[1] ?? name;
  return { name, label, scheme: /scheme:\s*light/.test(head) ? "light" : "dark", css, builtin: true };
};

const THEMES: ThemeFile[] = Object.entries(THEME_CSS)
  .map(([path, css]) => themeFile(path, css))
  .sort((a, b) => a.scheme.localeCompare(b.scheme) || a.name.localeCompare(b.name));

type Screen = { id: string; label: string; group: string; show: () => Partial<State> };

const ui = (patch: Partial<State["ui"]>): Partial<State> => ({ ui: { ...getState().ui, ...patch } });
const dialog = (d: Dialog): Partial<State> => ({ dialog: d });
const SETTINGS_LABELS: Record<SettingsSection, string> = { appearance: "Appearance", notifications: "Notifications", keyboard: "Keyboard", machines: "Machines", integrations: "Integrations", insights: "Insights", config: "Config file" };

/** A space made a moment ago, with no tab yet: the ground the "Start in" prototype is drawn on. */
const newSpace = (): Partial<State> => {
  const s = getState();
  const base = s.worktrees.find((w) => w.kind === "loose");
  if (!base) return {};
  const fresh = { ...base, id: "new-space", name: "New space", path: "/Users/you", tab_count: 0, pane_count: 0, last_active_ms: Date.now() };
  return { worktrees: [...s.worktrees, fresh], ...ui({ view: "worktree", activeWorktreeId: "new-space", rightMode: "closed" }) };
};

const SCREENS: Screen[] = [
  { id: "space", label: "Space", group: "Window", show: () => ui({ view: "worktree" }) },
  { id: "home", label: "Home", group: "Window", show: () => ui({ view: "home" }) },
  { id: "new-space", label: "New space", group: "Window", show: newSpace },
  { id: "start", label: "Start in", group: "Window", show: () => ui({ view: "start" }) },
  { id: "start-branch", label: "Start in, new branch", group: "Window", show: () => ({ startAt: { repoId: "tomo" }, ...ui({ view: "start" }) }) },
  { id: "rail", label: "Sidebar as rail", group: "Window", show: () => ui({ view: "worktree", leftMode: "minimal" }) },
  { id: "rails", label: "Both as rails", group: "Window", show: () => ui({ view: "worktree", leftMode: "minimal", rightMode: "minimal" }) },
  { id: "bare", label: "Both sides closed", group: "Window", show: () => ui({ view: "worktree", leftMode: "closed", rightMode: "closed" }) },
  { id: "folded", label: "Groups folded", group: "Window", show: () => ui({ view: "worktree", foldedGroups: ["pinned", "inbox"] }) },
  { id: "lost", label: "Daemon lost", group: "Window", show: () => ({ connected: false, daemonHealth: "disconnected" }) },
  ...SETTINGS_SECTIONS.map((s): Screen => ({ id: `settings-${s}`, label: SETTINGS_LABELS[s], group: "Settings", show: () => ({ settingsAt: s, ...ui({ view: "settings" }) }) })),
  { id: "palette", label: "Palette", group: "Overlays", show: () => ({ paletteOpen: true }) },
  { id: "palette-files", label: "Palette files", group: "Overlays", show: () => ({ paletteOpen: "files" }) },
  { id: "shortcuts", label: "Shortcuts", group: "Overlays", show: () => ({ shortcutsOpen: true }) },
  { id: "new-worktree", label: "New worktree", group: "Dialogs", show: () => dialog({ kind: "create-worktree", repoId: "tomo" }) },
  { id: "add-repo", label: "Add repo", group: "Dialogs", show: () => dialog({ kind: "add-repo" }) },
  { id: "reopen", label: "Reopen space", group: "Overlays", show: () => ({ paletteOpen: { closedOn: null } }) },
  { id: "confirm", label: "Confirm", group: "Dialogs", show: () => dialog({ kind: "confirm", title: "Archive Higashiura?", body: "The branch and its commits stay. The worktree folder and its tabs close.", confirmLabel: "Archive", destructive: true, onConfirm: () => {} }) },
  { id: "diagnostics", label: "Diagnostics", group: "Dialogs", show: () => dialog({ kind: "diagnostics" }) },
];

type Pick = { screen: string; theme: string; look: Look | null };

const readPick = (): Pick => {
  const q = new URLSearchParams(location.hash.split("?")[1] ?? "");
  const look = q.get("look");
  return { screen: q.get("screen") ?? "space", theme: q.get("theme") ?? "dusk", look: look === "herdr" || look === "slab" ? look : null };
};

function show(p: Pick): void {
  const lab = window.windowLab;
  const file = THEMES.find((t) => t.name === p.theme) ?? THEMES[0];
  if (!lab || !file) return;
  lab.reset();
  const config = { ...getState().config, theme: { name: file.name, light: "slab-light", dark: file.name, colors: {}, look: p.look } } as Config;
  setState({ config, themes: THEMES, paletteOpen: false, shortcutsOpen: false, dialog: null });
  applyTheme(document.documentElement, resolveTheme(config.theme, file.scheme === "dark", THEMES));
  setState(SCREENS.find((s) => s.id === p.screen)?.show() ?? {});
}

const menu = () => ({
  kind: "tomo-screens",
  screens: SCREENS.map(({ id, label, group }) => ({ id, label, group })),
  themes: THEMES.map(({ name, label, scheme }) => ({ name, label, scheme })),
});

/**
 * Dev-only: one screen of the window, drawn by the real components from the window lab fixtures. Open the dev server
 * with `#screen?screen=settings-appearance&theme=dusk&look=herdr`; a headless browser captures each screen for review.
 */
export function Screens() {
  const [labReady, setLabReady] = useState(false);
  useEffect(() => {
    const wait = window.setInterval(() => {
      if (!window.windowLab) return;
      window.clearInterval(wait);
      setLabReady(true);
    }, 30);
    return () => window.clearInterval(wait);
  }, []);
  useEffect(() => {
    if (!labReady) return;
    let rewrite = 0;
    const apply = () => {
      show(readPick());
      window.clearTimeout(rewrite);
      rewrite = window.setTimeout(() => window.windowLab?.write("higashiura-claude", `\x1bc${CLAUDE_OUT}`), 500);
    };
    apply();
    window.parent.postMessage(menu(), "*");
    window.addEventListener("hashchange", apply);
    return () => {
      window.clearTimeout(rewrite);
      window.removeEventListener("hashchange", apply);
    };
  }, [labReady]);
  return (
    <>
      <WindowLab />
      <TrafficLights />
    </>
  );
}

const LIGHTS = ["#ff5f57", "#febc2e", "#28c840"];

/** The macOS window controls, drawn where the real ones sit, so a captured screen shows what the window shows. */
function TrafficLights() {
  return (
    <div aria-hidden style={{ position: "fixed", top: "calc((var(--head-h) - 12px) / 2)", left: 13, zIndex: 9, display: "flex", gap: 8, pointerEvents: "none" }}>
      {LIGHTS.map((c) => (
        <span key={c} style={{ width: 12, height: 12, borderRadius: "50%", background: c, boxShadow: "inset 0 0 0 0.5px rgb(0 0 0 / 0.2)" }} />
      ))}
    </div>
  );
}
