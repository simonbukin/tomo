import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebglAddon } from "@xterm/addon-webgl";
import { UnicodeGraphemesAddon } from "@xterm/addon-unicode-graphemes";
import { useEffect, useRef, useState } from "react";
import { encodeBase64, onPaneOutput, rpc } from "./api";
import { applyZoom, focusPane, runAction } from "./actions";
import { keyOverride, zoomKey } from "./appearance";
import { useResolvedTheme, xtermTheme } from "./theme";
import { findAction } from "./keys";
import { failQuietly, getState, useStore } from "./store";
import { keyBindings } from "./bindings";
import { registerTerminal } from "./terminals";
import { listenFileDrop, pasteClipboard, registerTerminalLinks } from "./terminalHooks";
import { openMenu } from "./contextMenu";
import { terminalMenu } from "./menus";
import { dismissOrigin } from "./commands/panes";
import { PaneLifeBar } from "./PaneBar";
import { usePaneLife } from "./usePaneLife";
import { ORIGIN_NOTE_MS } from "./paneBarModel";
import { SleepView } from "./SleepView";
import { attachEchoLayer } from "./echoLayer";
import { echoEnabled } from "./predictiveEcho";
import { machineOf } from "./spaces";
import type { Id } from "./types";
import "@xterm/xterm/css/xterm.css";

export function TerminalPane({ paneId, active }: { paneId: Id; active: boolean }) {
  const config = useStore((s) => s.config);
  const theme = useResolvedTheme();
  const connectionNonce = useStore((s) => s.connectionNonce);
  const sleep = useStore((s) => s.agents[paneId]?.sleep ?? null);
  const sleeping = sleep !== null;
  const hostRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const { life, look, wakingSince } = usePaneLife(paneId, active);
  const [typedWhileWaking, setTypedWhileWaking] = useState(false);
  const inert = useRef(look.inert);
  inert.current = look.inert;
  const shown = useRef(active);
  shown.current = active;
  const noteShown = useRef(false);
  noteShown.current = life?.kind === "restored" || life?.kind === "resumed";
  const typed = () => {
    if (noteShown.current) dismissOrigin(paneId);
  };

  useEffect(() => {
    const host = hostRef.current;
    if (!host || !config || sleeping) return;
    const term = new Terminal({
      allowProposedApi: true,
      fontFamily: config.font_family,
      fontSize: config.font_size,
      scrollback: config.scrollback_lines,
      cursorBlink: true,
      macOptionIsMeta: true,
      theme: xtermTheme(theme),
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.loadAddon(new UnicodeGraphemesAddon());
    term.open(host);
    const stopLinks = registerTerminalLinks(term, paneId, host);
    const stopFileDrop = listenFileDrop(host, paneId, { isShown: () => shown.current, isInert: () => inert.current });
    try {
      const webgl = new WebglAddon();
      webgl.onContextLoss(() => webgl.dispose());
      term.loadAddon(webgl);
    } catch {}
    termRef.current = term;
    const unregister = registerTerminal(paneId, { term, el: host, focus: () => term.focus() });
    const machine = machineOf(paneId);
    const echo = attachEchoLayer(term, () => {
      const s = getState();
      const rttMs = s.machines.find((m) => m.name === machine)?.rtt_ms;
      return { on: echoEnabled(s.config?.predictive_echo ?? "auto", machine, rttMs), rttMs };
    });

    term.attachCustomKeyEventHandler((e) => {
      if (e.type !== "keydown") return true;
      const zoom = zoomKey(e);
      if (zoom) {
        e.preventDefault();
        applyZoom(zoom);
        return false;
      }
      const override = inert.current ? null : keyOverride(e);
      if (override !== null) {
        e.preventDefault();
        echo.key(override);
        rpc("pane_send", { pane_id: paneId, data_base64: encodeBase64(override) }).catch(failQuietly("pane_send"));
        return false;
      }
      const action = findAction(e, keyBindings(getState()));
      if (action) {
        e.preventDefault();
        runAction(action, "key");
        return false;
      }
      if (inert.current) return false;
      if (e.metaKey && e.key.toLowerCase() === "c" && term.hasSelection()) {
        navigator.clipboard.writeText(term.getSelection()).catch(() => {});
        return false;
      }
      if (e.metaKey && e.key.toLowerCase() === "v") {
        void pasteClipboard(term);
        return false;
      }
      return true;
    });

    const send = (data: string) => rpc("pane_send", { pane_id: paneId, data_base64: encodeBase64(data) }).catch(failQuietly("pane_send"));
    term.onData((data) => {
      if (inert.current) return;
      typed();
      echo.key(data);
      void send(data);
    });
    term.onBinary((data) => {
      if (inert.current) return;
      echo.key(data);
      void rpc("pane_send", { pane_id: paneId, data_base64: btoa(data) }).catch(failQuietly("pane_send"));
    });
    term.onResize(({ cols, rows }) => rpc("pane_resize", { pane_id: paneId, cols, rows }).catch(failQuietly("pane_resize")));
    term.onSelectionChange(() => {
      if (term.hasSelection()) navigator.clipboard.writeText(term.getSelection()).catch(() => {});
    });

    const unsub = onPaneOutput(paneId, (bytes) => term.write(bytes, echo.output));
    let settle = 0;
    // A resize clears the canvas and asks for a render on the next animation frame. Inside a frame
    // callback that render lands one frame late, and the frame between paints an empty terminal.
    const refit = () => {
      window.clearTimeout(settle);
      settle = window.setTimeout(() => {
        if (host.clientWidth <= 0 || host.clientHeight <= 0) return;
        fit.fit();
        const screen = host.querySelector(".xterm-screen");
        const limit = host.getBoundingClientRect().bottom - parseFloat(getComputedStyle(host).paddingBottom);
        if (screen && screen.getBoundingClientRect().bottom > limit + 0.5 && term.rows > 2) term.resize(term.cols, term.rows - 1);
      }, 90);
    };
    const observer = new ResizeObserver(refit);
    observer.observe(host);
    fit.fit();
    rpc("pane_attach", { pane_id: paneId }).catch(failQuietly("pane_attach"));
    const onFocus = () => focusPane(paneId);
    host.addEventListener("mousedown", onFocus);

    return () => {
      host.removeEventListener("mousedown", onFocus);
      stopLinks();
      stopFileDrop();
      observer.disconnect();
      window.clearTimeout(settle);
      unsub();
      unregister();
      echo.dispose();
      rpc("pane_detach", { pane_id: paneId }).catch(failQuietly("pane_detach"));
      term.dispose();
      termRef.current = null;
    };
  }, [paneId, connectionNonce, sleeping, config?.font_family, config?.font_size, config?.scrollback_lines]);

  useEffect(() => {
    if (active) termRef.current?.focus();
  }, [active]);

  useEffect(() => {
    const term = termRef.current;
    if (term) term.options.theme = xtermTheme(theme);
  }, [theme]);

  useEffect(() => {
    if (life?.kind !== "restored" && life?.kind !== "resumed") return;
    const timer = window.setTimeout(() => dismissOrigin(paneId), ORIGIN_NOTE_MS);
    return () => window.clearTimeout(timer);
  }, [life?.kind]);

  useEffect(() => {
    if (life?.kind !== "waking") setTypedWhileWaking(false);
  }, [life?.kind]);

  const onTerminalMenu = (e: React.MouseEvent) => {
    const term = termRef.current;
    if (!term) return;
    if (term.modes.mouseTrackingMode !== "none" && !e.shiftKey) return e.preventDefault();
    focusPane(paneId);
    openMenu(e, terminalMenu(paneId, {
      hasSelection: term.hasSelection(),
      copy: () => void navigator.clipboard.writeText(term.getSelection()).catch(() => {}),
      paste: () => void pasteClipboard(term),
      selectAll: () => term.selectAll(),
      clear: () => term.clear(),
    }), "terminal");
  };
  return (
    <div className="pane-wrap" data-pane-id={paneId}>
      <div className={`pane${active ? " pane-active" : ""}`} data-dim={look.dim || undefined} data-inert={look.inert || undefined} data-life={life?.kind}>
        {sleep ? <SleepView paneId={paneId} waking={sleep === "waking"} active={active} onKeyWhileWaking={() => setTypedWhileWaking(true)} /> : <div className="pane-body" ref={hostRef} onContextMenu={onTerminalMenu} />}
        {life && <PaneLifeBar paneId={paneId} life={life} wakingSince={wakingSince ?? undefined} typedWhileWaking={typedWhileWaking} />}
      </div>
    </div>
  );
}
