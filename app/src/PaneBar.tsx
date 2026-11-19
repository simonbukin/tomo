import { X } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { closePane, openExternalUrl, resolveCheckpoint } from "./actions";
import { copyLog, dismissOrigin, openTranscript, restartAgent, restartShell } from "./commands/panes";
import { Button, cx, IconButton } from "./components/ui";
import { shownPane } from "./layoutModel";
import { barTone, barWords, orderedActions, tabExtra, type BarTone, type PaneBarAction, type PaneLife } from "./paneBarModel";
import { AgentMark, StateMark } from "./StateMark";
import { useStore } from "./store";
import { useOriginNote } from "./usePaneLife";
import type { AgentPresence, Id, Tab } from "./types";

export type { PaneBarAction } from "./paneBarModel";

export type WordTone = "plain" | "quiet" | "back" | "wait" | "gone";

export interface PaneBarProps {
  /** The tint of the whole bar. Neutral by default; yellow when it waits on you; red when the line is gone. */
  readonly tone?: BarTone;
  readonly icon?: ReactNode;
  /** The state word, in its colour. */
  readonly word: ReactNode;
  readonly wordTone?: WordTone;
  readonly detail?: ReactNode;
  /** A second line under the words, such as the message of a review request. */
  readonly note?: ReactNode;
  /** A quiet Close at the left end. */
  readonly onClose?: () => void;
  /** Quiet text or a link at the right, before the actions. */
  readonly aside?: ReactNode;
  /** At most two; the primary one goes last. */
  readonly actions?: readonly PaneBarAction[];
  /** A × at the right end. */
  readonly onDismiss?: () => void;
  /** `foot` under a terminal, `head` over a file. */
  readonly edge?: "foot" | "head";
  readonly className?: string;
}

/**
 * The one bar of a pane: optional Close, an icon, the state word and a detail, then at most two actions with the main
 * one rightmost. Terminal tabs put it at the foot, file tabs at the top. See the System and Lifecycle boards.
 */
export function PaneBar({ tone = "neutral", icon, word, wordTone, detail, note, onClose, aside, actions = [], onDismiss, edge = "foot", className }: PaneBarProps) {
  return (
    <div className={cx("pane-bar", className)} data-tone={tone} data-edge={edge} data-close={onClose ? "" : undefined} role="status">
      {onClose && (
        <Button variant="ghost" size="sm" className="pane-bar-close" onClick={onClose}>
          Close
        </Button>
      )}
      <div className="pane-bar-text">
        <div className="pane-bar-line">
          {icon && <span className="pane-bar-icon">{icon}</span>}
          <span className="pane-bar-word" data-tone={wordTone ?? tone}>
            {word}
          </span>
          {detail && <span className="pane-bar-detail">{detail}</span>}
        </div>
        {note && <div className="pane-bar-note">{note}</div>}
      </div>
      {aside && <span className="pane-bar-aside">{aside}</span>}
      {orderedActions(actions).map((a) => (
        <Button key={a.label} size="sm" variant={a.primary ? "default" : "subtle"} className="pane-bar-action" disabled={a.disabled} onClick={a.run}>
          {a.label}
        </Button>
      ))}
      {onDismiss && (
        <IconButton label="Dismiss" className="pane-bar-dismiss" onClick={onDismiss}>
          <X className="icon" />
        </IconButton>
      )}
    </div>
  );
}

/** Seconds since `since`, counted up once a second. */
function useSeconds(since: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return Math.max(0, Math.floor((now - since) / 1000));
}

/** Re-renders once a minute, so "12m ago" stays true. */
function useMinute(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

const Firefly = () => <StateMark mark="working" waking />;

function WakingAside({ since, typed }: { since: number; typed: boolean }) {
  const seconds = useSeconds(since);
  return <>{typed ? "your keys wait until it is back" : `${seconds}s`}</>;
}

export interface PaneLifeBarProps {
  readonly paneId: Id;
  readonly life: PaneLife;
  /** When the pane started to wake, for the seconds counter. */
  readonly wakingSince?: number;
  /** A key was pressed while the pane wakes. */
  readonly typedWhileWaking?: boolean;
}

/** The pane bar for each state of the pane's life. */
export function PaneLifeBar({ paneId, life, wakingSince, typedWhileWaking = false }: PaneLifeBarProps) {
  const now = useMinute();
  const replacing = useStore((s) => !!s.replacing[paneId]);
  const { word, detail } = barWords(life, now);
  const tone = barTone(life);
  switch (life.kind) {
    case "unreachable":
      return (
        <PaneBar
          tone={tone}
          icon={<StateMark mark="failed" />}
          word={word}
          aside={
            life.state === "unreachable" || life.state === "connecting" ? (
              <span className="pane-bar-back">
                <Firefly />
                reconnecting
              </span>
            ) : undefined
          }
        />
      );
    case "checkpoint":
      return (
        <PaneBar
          tone={tone}
          word={word}
          detail={detail}
          note={`"${life.message}"`}
          actions={[...(life.url ? [{ label: "Open app", run: () => openExternalUrl(life.url!) }] : []), { label: "Resolve", primary: true, run: () => resolveCheckpoint(life.itemId) }]}
        />
      );
    case "waking":
      return <PaneBar tone={tone} icon={<Firefly />} word={word} detail={detail} aside={<WakingAside since={wakingSince ?? Date.now()} typed={typedWhileWaking} />} />;
    case "asleep":
      return <PaneBar icon={<StateMark mark="sleeping" />} word={word} wordTone="plain" detail={detail} aside={<Button variant="link" className="pane-bar-link" onClick={() => void openTranscript(paneId)}>Transcript</Button>} />;
    case "crashed": {
      const agent = life.agent;
      return (
        <PaneBar
          onClose={() => closePane(paneId)}
          word={word}
          wordTone="gone"
          detail={detail}
          actions={[{ label: "Copy log", run: () => copyLog(paneId) }, agent ? { label: life.session ? "Resume" : "New session", primary: true, disabled: replacing, run: () => restartAgent(paneId, agent, life.session) } : { label: "Restart", primary: true, disabled: replacing, run: () => restartShell(paneId) }]}
        />
      );
    }
    case "exited": {
      const agent = life.agent;
      const actions: PaneBarAction[] = agent
        ? [{ label: "New session", primary: !life.session, disabled: replacing, run: () => restartAgent(paneId, agent, null) }, ...(life.session ? [{ label: "Resume", primary: true, disabled: replacing, run: () => restartAgent(paneId, agent, life.session) }] : [])]
        : [{ label: "Restart", primary: true, disabled: replacing, run: () => restartShell(paneId) }];
      return <PaneBar onClose={() => closePane(paneId)} word={<span title={life.code === null ? undefined : `exit code ${life.code}`}>{word}</span>} wordTone="quiet" actions={actions} />;
    }
    case "restored":
    case "resumed":
      return <PaneBar tone={tone} word={word} detail={detail} onDismiss={() => dismissOrigin(paneId)} />;
  }
}

/** A small sun: the agent of this tab never sleeps. */
function SunMark({ small, className }: { small?: boolean; className?: string }) {
  return (
    <span className={cx("state mark glyph", small && "state-small", className)} data-mark="awake" title="kept awake">
      <svg viewBox="0 0 16 16" aria-hidden>
        <circle className="sun" cx={8} cy={8} r={2.6} />
        <path className="rays" d="M8 1.8v1.6M8 12.6v1.6M1.8 8h1.6M12.6 8h1.6M3.6 3.6l1.1 1.1M11.3 11.3l1.1 1.1M3.6 12.4l1.1-1.1M11.3 4.7l1.1-1.1" />
      </svg>
    </span>
  );
}

/** A plain dot in a state colour: red when the process is gone, blue when the pane came back after a restart. */
function DotMark({ tone, title, small, className }: { tone: "gone" | "back"; title: string; small?: boolean; className?: string }) {
  return (
    <span className={cx("state mark glyph", small && "state-small", className)} data-mark={tone === "gone" ? "failed" : "back"} title={title}>
      <svg viewBox="0 0 16 16" aria-hidden>
        <circle className="core" cx={8} cy={8} r={3.8} />
      </svg>
    </span>
  );
}

/** The trailing mark of a tab: the pane's life first, then the agent's mark. Export for the tab bar. */
export function TabMark({ tab, agent, small, className, fallback }: { tab: Tab; agent: AgentPresence | null; small?: boolean; className?: string; fallback?: ReactNode }) {
  const paneId = shownPane(tab);
  const pane = useStore((s) => (paneId ? s.panes[paneId] : undefined));
  const own = useStore((s) => (paneId ? s.agents[paneId] : undefined));
  const originNote = useOriginNote(paneId ?? "");
  const extra = tabExtra(pane, own, originNote, Date.now());
  if (extra?.kind === "gone" || extra?.kind === "back") return <DotMark tone={extra.kind} title={extra.title} small={small} className={className} />;
  if (extra?.kind === "awake") return <SunMark small={small} className={className} />;
  return agent ? <AgentMark agent={agent} small={small} className={className} /> : <>{fallback}</>;
}
