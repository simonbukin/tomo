import { getCurrentWebview } from "@tauri-apps/api/webview";
import { StartIn } from "./StartIn";
import { lazy, Suspense, useEffect, type ComponentType } from "react";
import { addonViews, builtins } from "./addons";
import { onConnection, onFrame, rpc, rpcParsed, startEventPump } from "./api";
import { snapshotSchema } from "./schemas";
import { allActions, applyZoom, markSeen, runAction } from "./actions";
import { setCatalog, startInsights } from "./insights";
import { zoomKey } from "./appearance";
import { applyTheme, useResolvedTheme } from "./theme";
import type { ThemeFile } from "./types";
import { openSplash } from "./splash";
import { TooltipProvider } from "./components/ui";
import { Dialogs } from "./Dialogs";
import { Home } from "./Home";
import { findAction } from "./keys";
import { EditorHost } from "./editor/EditorPane";
import { LayoutStack, PaneOpening } from "./Layout";
import { MenuHost } from "./MenuHost";
import { Palette } from "./Palette";
import { RightSidebar } from "./RightSidebar";
import { Settings } from "./Settings";
import { useAppMenu } from "./appMenu";
import { useDockBadge } from "./dockBadge";
import { ShortcutReference } from "./ShortcutReference";
import { opensShortcutHelp } from "./shortcuts";
import { Sidebar } from "./Sidebar";
import { activeTab, failQuietly, getState, setState, useStore } from "./store";
import { applyFrame, applySnapshot } from "./daemonSync";
import { keyBindings } from "./bindings";
import { LayoutDnd } from "./LayoutDnd";
import { focusTerminal } from "./terminals";
import { BottomStrip } from "./shell/BottomStrip";
import { LeftRail } from "./shell/LeftRail";
import { ResizeHandle } from "./shell/ResizeHandle";
import { RightRail } from "./shell/RightRail";
import { shellLayout } from "./shell/sidebarMode";
import { ToastDock } from "./shell/ToastDock";
import { CenterHead, WindowToggles } from "./shell/TopStrip";
import { ShellLoading } from "./states";
import { useWindowChrome, useWindowWidth } from "./windowChrome";
import { useAgentSeen } from "./agentSeen";
import { useMoves } from "./motion/moves";
import { useLinger } from "./useLinger";

/** Dev-only harnesses, each behind its own URL hash. Never linked from the product. */
const DEV_ROUTES: Record<string, () => Promise<{ default: ComponentType }>> = {
  "#ui-torture": () => import("./dev/UiTorture").then((m) => ({ default: m.UiTorture })),
  "#ui-gallery": () => import("./dev/Gallery").then((m) => ({ default: m.Gallery })),
  "#sidebar-lab": () => import("./dev/SidebarLab").then((m) => ({ default: m.SidebarLab })),
  "#terminal-lab": () => import("./dev/TerminalLab").then((m) => ({ default: m.TerminalLab })),
  "#editor-lab": () => import("./dev/EditorLab").then((m) => ({ default: m.EditorLab })),
  "#echo-lab": () => import("./dev/EchoLab").then((m) => ({ default: m.EchoLab })),
  "#window-lab": () => import("./dev/WindowLab").then((m) => ({ default: m.WindowLab })),
  "#screen": () => import("./dev/Screens").then((m) => ({ default: m.Screens })),
};

const devRoute = import.meta.env.DEV ? DEV_ROUTES[window.location.hash.split("?")[0]] : undefined;
const DevHarness = devRoute ? lazy(devRoute) : () => null;

/** The core views that fill the centre instead of Home. Home renders when no entry and no addon claims the view. */
const CORE_CENTER: Record<string, ComponentType> = { settings: Settings, start: StartIn };

export function App() {
  useEffect(() => {
    if (devRoute) openSplash();
  }, []);
  return (
    <TooltipProvider>
      {devRoute ? (
        <Suspense fallback={null}>
          <DevHarness />
        </Suspense>
      ) : (
        <Shell />
      )}
      <MenuHost />
    </TooltipProvider>
  );
}

const SPLASH_MAX_WAIT_MS = 1500;

/** The daemon polls slowly while no window shows (docs/battery.md). */
const tellVisibility = () => void rpc("client_visible", { visible: !document.hidden }).catch(failQuietly("client_visible"));

function Shell() {
  useEffect(() => {
    const offFrame = onFrame(applyFrame);
    const offConn = onConnection((up) => {
      setState((s) => ({ connected: up, daemonHealth: up ? "healthy" : "reconnecting", connectionNonce: up ? s.connectionNonce + 1 : s.connectionNonce }));
      if (up) {
        rpcParsed("subscribe", snapshotSchema).then(applySnapshot).catch(failQuietly("subscribe"));
        tellVisibility();
        rpc<ThemeFile[]>("theme_list").then((themes) => setState({ themes })).catch(failQuietly("theme_list"));
      }
    });
    startEventPump();
    document.addEventListener("visibilitychange", tellVisibility);
    const stopInsights = startInsights();
    setCatalog(allActions({ withUnoffered: true }).map((a) => a.id));
    return () => {
      offFrame();
      offConn();
      document.removeEventListener("visibilitychange", tellVisibility);
      stopInsights();
    };
  }, []);
  return <ShellFrame />;
}

/** The window itself: everything the daemon link fills. The window lab renders it from fixtures. */
export function ShellFrame() {
  const connected = useStore((s) => s.connected);
  const loaded = useStore((s) => s.loaded);
  const ui = useStore((s) => s.ui);
  const worktree = useStore((s) => s.worktrees.find((w) => w.id === s.ui.activeWorktreeId) ?? null);
  const tab = useStore((s) => activeTab(s, s.ui.view === "worktree" ? s.ui.activeWorktreeId : null));
  const focusRequest = useStore((s) => s.focusRequest);
  useWindowChrome();
  useAgentSeen();
  useMoves();
  const windowWidth = useWindowWidth();
  useAppMenu();
  useDockBadge();
  const theme = useResolvedTheme();

  useEffect(() => {
    window.addEventListener("blur", markSeen);
    return () => window.removeEventListener("blur", markSeen);
  }, []);

  useEffect(() => {
    if (!focusRequest) return;
    const t = window.setTimeout(() => focusTerminal(focusRequest.pane_id), 60);
    return () => window.clearTimeout(t);
  }, [focusRequest?.nonce]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (opensShortcutHelp(e)) {
        e.preventDefault();
        runAction("keyboard_shortcuts", "key");
        return;
      }
      if (target?.closest(".xterm")) return;
      const zoom = zoomKey(e);
      if (zoom) {
        e.preventDefault();
        applyZoom(zoom);
        return;
      }
      const action = findAction(e, keyBindings(getState()));
      if (!action) return;
      const typing = target && (target.tagName === "INPUT" || target.tagName === "SELECT" || target.tagName === "TEXTAREA");
      if (typing && !["palette", "home", "toggle_left_sidebar", "toggle_right_sidebar", "next_attention", "next_needs_you"].includes(action)) return;
      e.preventDefault();
      runAction(action, "key");
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  useEffect(() => {
    if (ui.view === "worktree" && worktree && loaded && !tab) rpc("worktree_open", { worktree_id: worktree.id }).catch(failQuietly("worktree_open"));
  }, [ui.view, worktree?.id, loaded, tab?.id]);

  const appearance = ui.appearance;
  // Before the snapshot there is no config, so the theme falls back to the OS scheme; the
  // remembered scheme that index.html set is the better guess until then.
  useEffect(() => {
    if (loaded) applyTheme(document.documentElement, theme);
  }, [theme, loaded]);

  useEffect(() => {
    if (loaded) openSplash();
  }, [loaded]);

  useEffect(() => {
    const giveUp = window.setTimeout(openSplash, SPLASH_MAX_WAIT_MS);
    return () => window.clearTimeout(giveUp);
  }, []);

  useEffect(() => {
    try {
      getCurrentWebview().setZoom(appearance.zoom).catch(() => {});
    } catch {}
  }, [appearance.zoom]);

  const showWorktree = ui.view === "worktree" && worktree;
  const addonView = addonViews().find((v) => v.id === ui.view);
  const CoreCenter = CORE_CENTER[ui.view];
  const layout = shellLayout(ui, windowWidth, !!showWorktree);
  const leftShown = useLinger(layout.left === "open");
  const rightShown = useLinger(layout.right === "open");
  return (
    <div className="app" data-left={layout.left} data-right={layout.right} data-right-toggle={showWorktree ? "" : undefined} style={{ ["--left-col" as string]: `${layout.leftCol}px`, ["--right-col" as string]: `${layout.rightCol}px`, ["--left-open" as string]: `${ui.leftWidth}px`, ["--right-open" as string]: `${ui.rightWidth}px` }}>
      {layout.left === "minimal" && <LeftRail />}
      <div className="shell-keep" hidden={!leftShown}>
        <Sidebar />
      </div>
      <main className="center">
        <CenterHead worktree={showWorktree ? worktree : null} layout={layout} />
        {!loaded && <ShellLoading connected={connected} />}
        {loaded && !showWorktree && addonView && (
          <Suspense fallback={<addonView.fallback />}>
            <addonView.component />
          </Suspense>
        )}
        {loaded && !showWorktree && CoreCenter && <CoreCenter />}
        {loaded && !showWorktree && !addonView && !CoreCenter && <Home />}
        {loaded && showWorktree && (
          <LayoutDnd>
            {tab ? <LayoutStack active={tab} /> : <PaneOpening />}
          </LayoutDnd>
        )}
      </main>
      {showWorktree && layout.right === "minimal" && <RightRail worktree={worktree} />}
      {showWorktree && (
        <div className="shell-keep" hidden={!rightShown}>
          <RightSidebar worktree={worktree} />
        </div>
      )}
      <ResizeHandle side="left" width={layout.leftCol} />
      {showWorktree && <ResizeHandle side="right" width={layout.rightCol} />}
      <Palette />
      <ShortcutReference />
      <Dialogs />
      {builtins.map((a) => a.mount && <a.mount key={a.id} />)}
      <EditorHost />
      <BottomStrip left={layout.left} />
      <WindowToggles layout={layout} right={!!showWorktree} />
      <ToastDock />
    </div>
  );
}
