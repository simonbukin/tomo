import { droppedAt, useFrameRate } from "../frameRate";
import { Bot, CircleHelp, GitBranch, Plus, Settings } from "lucide-react";
import { useEffect, useState } from "react";
import { runAction } from "../actions";
import { builtins } from "../addons";
import { rpcParsed } from "../api";
import { systemStatsSchema } from "../schemas";
import { openSettings } from "../commands/settings";
import { IconButton, RevealButton } from "../components/ui";
import { useShortcuts } from "../shortcuts";
import { failQuietly, formatBytes, setState, useStore } from "../store";
import type { SidebarMode, SystemStats } from "../types";
import { stripMetrics, systemDetail } from "./bottomModel";
import { HealthArea } from "./Diagnostics";
import { HoverPopover } from "./HoverPopover";
import { StatusSlot } from "./StatusSlot";
import { ModStatusItems } from "../mods/slots";
import { spaceStatus } from "../spaces";

/**
 * The fixed bottom strip, aligned to the shell columns: help and settings, addon items, the status message, system metrics,
 * and daemon health. `left` is the mode on screen from `shellLayout`, which can differ from the saved mode.
 */
export function BottomStrip({ left }: { left: SidebarMode }) {
  return (
    <footer className="bottom-strip" data-left={left}>
      {left !== "closed" && <HelpControls minimal={left === "minimal"} />}
      <div className="bottom-middle">
        <div className="bottom-items">
          <SpaceStatus />
          {builtins.map(({ id, bottomItem: Item }) => Item && <Item key={id} />)}
          <ModStatusItems />
        </div>
        <div className="bottom-status">
          <StatusSlot />
        </div>
        <SystemMetrics />
      </div>
      <div className="bottom-right">
        <SettingsButton />
        <HealthArea />
      </div>
    </footer>
  );
}

function SpaceStatus() {
  const w = useStore((s) => (s.ui.view === "worktree" ? s.worktrees.find((x) => x.id === s.ui.activeWorktreeId) : undefined));
  const agents = useStore((s) => s.agents);
  if (!w) return null;
  const status = spaceStatus(w, Object.values(agents));
  return (
    <span className="space-status">
      {status.branch && (
        <span className="space-status-item">
          <GitBranch className="icon" aria-hidden />
          <span className="mono">{status.branch}</span>
        </span>
      )}
      <span className="space-status-item">
        <Bot className="icon" aria-hidden />
        {status.agents === 1 ? "1 agent" : `${status.agents} agents`}
      </span>
    </span>
  );
}

const addRepo = () => setState({ dialog: { kind: "add-repo" } });

function HelpControls({ minimal }: { minimal: boolean }) {
  const shortcut = useShortcuts();
  return (
    <div className="bottom-left">
      <IconButton label="Keyboard shortcuts" shortcut={shortcut("keyboard_shortcuts")} tooltipSide="top" onClick={() => runAction("keyboard_shortcuts", "button")}>
        <CircleHelp className="icon" />
      </IconButton>
      {minimal ? (
        <IconButton label="New repo" tooltipSide="top" className="bottom-add" onClick={addRepo}>
          <Plus className="icon" />
        </IconButton>
      ) : (
        <RevealButton label="new repo" name="New repo" className="bottom-add" onClick={addRepo}>
          <Plus className="icon" />
        </RevealButton>
      )}
    </div>
  );
}

function SettingsButton() {
  const shortcut = useShortcuts();
  return (
    <IconButton label="Settings" shortcut={shortcut("settings")} tooltipSide="top" onClick={() => openSettings()}>
      <Settings className="icon" />
    </IconButton>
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
