import { droppedAt, useFrameRate } from "../frameRate";
import { invoke } from "@tauri-apps/api/core";
import { CircleHelp, Settings } from "lucide-react";
import { useEffect, useState } from "react";
import { runAction } from "../actions";
import { builtins } from "../addons";
import { rpcParsed } from "../api";
import { systemStatsSchema } from "../schemas";
import { openSettings } from "../commands/settings";
import { Button, IconButton } from "../components/ui";
import { GlyphText } from "../GlyphText";
import { StateMark } from "../StateMark";
import { useShortcuts } from "../shortcuts";
import { failQuietly, formatBytes, setState, useStore } from "../store";
import type { SidebarMode, SystemStats } from "../types";
import { stripMetrics, systemDetail } from "./bottomModel";
import { HealthArea } from "./Diagnostics";
import { HoverPopover } from "./HoverPopover";
import type { DaemonLine } from "./daemonHealth";
import { NewMenu } from "./NewMenu";
import { SidebarToggle } from "./TopStrip";
import { StatusSlot } from "./StatusSlot";
import { useDaemonLine } from "./useDaemonHealth";

/**
 * The fixed bottom strip. Its left part is as wide as the sidebar: the New menu, help and settings. The rest holds
 * the status line at its left end, then addon items, this Mac's load and the version. When the daemon is lost, the
 * daemon line takes the place of the status line and the load, and the bar takes its only colour.
 * `left` is the mode on screen from `shellLayout`, which can differ from the saved mode.
 */
export function BottomStrip({ left }: { left: SidebarMode }) {
  const line = useDaemonLine();
  return (
    <footer className="bottom-strip" data-left={left} data-daemon={line?.kind}>
      <BottomLeft left={left} />
      <div className="bottom-middle">
        <div className="bottom-status">{line ? <DaemonStatus line={line} /> : <StatusSlot />}</div>
        <div className="bottom-items">
          {builtins.map(({ id, bottomItem: Item }) => Item && <Item key={id} />)}
        </div>
        {line?.kind !== "lost" && <SystemMetrics />}
      </div>
      <div className="bottom-right">
        <HealthArea />
      </div>
    </footer>
  );
}

/** Under a rail, the strip's left cell is one rail wide and holds only the sidebar control; the rail holds the rest. */
function BottomLeft({ left }: { left: SidebarMode }) {
  return <div className="bottom-left">{left === "minimal" ? <SidebarToggle side="left" mode="minimal" /> : <LeftTools side="top" />}</div>;
}

/** New, help and settings: in a row under the sidebar, in a column at the foot of the rail. */
export function LeftTools({ side }: { side: "top" | "right" }) {
  const shortcut = useShortcuts();
  return (
    <>
      <NewMenu side="top" align="start" tooltipSide="top" className="bottom-add" />
      {side === "top" && <span className="bottom-left-gap" />}
      <IconButton label="Keyboard shortcuts" shortcut={shortcut("keyboard_shortcuts")} tooltipSide={side} onClick={() => runAction("keyboard_shortcuts", "button")}>
        <CircleHelp className="icon" />
      </IconButton>
      <IconButton label="Settings" shortcut={shortcut("settings")} tooltipSide={side} onClick={() => openSettings()}>
        <Settings className="icon" />
      </IconButton>
    </>
  );
}

const startDaemon = () => invoke("daemon_start").catch(failQuietly("daemon_start"));

/** The daemon line: lost with the blue reconnecting ring, then "connected" in the same place for a moment. */
function DaemonStatus({ line }: { line: NonNullable<DaemonLine> }) {
  const lost = line.kind === "lost";
  return (
    <span className="daemon-line" data-kind={line.kind} role="status" aria-live="polite">
      {lost && (
        <span className="daemon-lost">
          <StateMark mark="failed" hidden />
          Daemon not responding
        </span>
      )}
      <span className="daemon-retry">
        {lost ? <StateMark mark="working" waking hidden /> : <StateMark mark="done" hidden />}
        <GlyphText text={lost ? "reconnecting" : "connected"} />
      </span>
      {lost && line.retry && (
        <Button variant="subtle" size="sm" className="daemon-try" onClick={startDaemon}>
          Try again
        </Button>
      )}
    </span>
  );
}

function FrameMeter() {
  const [on, setOn] = useState(true);
  const report = useFrameRate(on);
  const late = report ? report.longestGapMs > droppedAt(report.fps) : false;
  const label = report
    ? `${report.fps} frames per second, longest gap ${report.longestGapMs} milliseconds. Click to stop counting.`
    : "Frames are not being counted. Click to start.";
  return (
    <button type="button" className={`metric frame-meter${late ? " tone-warning" : ""}`} aria-label={label} title={label} onClick={() => setOn((was) => !was)}>
      <span className="metric-label">FPS</span>
      <span className="num">{report ? report.fps : "\u2014"}</span>
    </button>
  );
}

function SystemMetrics() {
  const stats = useStore((s) => (s.connected ? s.system : null));
  const nonce = useStore((s) => s.connectionNonce);
  useEffect(() => {
    if (!nonce) return;
    rpcParsed("system_stats", systemStatsSchema)
      .then((system) => system?.memory_total_bytes && setState({ system }))
      .catch(failQuietly("system_stats"));
  }, [nonce]);
  if (!stats) return <div className="bottom-metrics" />;
  const metrics = stripMetrics(stats);
  return (
    <div className="bottom-metrics">
      <FrameMeter />
      <HoverPopover
        align="end"
        title="System"
        preview={<SystemDetail stats={stats} />}
        detail={<SystemDetail stats={stats} />}
        trigger={
          <button type="button" className="bottom-item metrics" aria-label={metrics.map((m) => `${m.label} ${m.value}`).join(", ")}>
            {metrics.map((m) => (
              <span key={m.label} className={`metric tone-${m.tone}`}>
                <span className="metric-label">{m.label}</span>
                <span className="num">{m.value}</span>
              </span>
            ))}
          </button>
        }
      />
    </div>
  );
}

function SystemDetail({ stats }: { stats: SystemStats }) {
  const top = stats.top_worktree;
  const name = useStore((s) => (top ? (s.worktrees.find((w) => w.id === top.worktree_id)?.name ?? null) : null));
  return (
    <div className="kv-list">
      {systemDetail(stats).map((m) => (
        <div key={m.label} className={`kv-line tone-${m.tone}`}>
          <span className="kv-key">{m.label}</span>
          <span className="num">{m.value}</span>
        </div>
      ))}
      {top && name && (
        <>
          <div className="bottom-pop-label">Top worktree</div>
          <div className="kv-line">
            <span className="kv-key">{name}</span>
            <span className="num">{formatBytes(top.rss_bytes)}</span>
          </div>
        </>
      )}
      {stats.daemon_rss_bytes > 0 && (
        <div className="kv-line muted">
          <span className="kv-key">Tomo daemon</span>
          <span className="num">{formatBytes(stats.daemon_rss_bytes)}</span>
        </div>
      )}
    </div>
  );
}
