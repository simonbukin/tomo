import { Star } from "lucide-react";
import { Fragment, type ReactNode } from "react";
import { killPaneTree, openExternalUrl } from "./actions";
import { worktreeLinks } from "./addons";
import { cx } from "./components/ui";
import { LinkList } from "./LinkList";
import { linkGroups } from "./linkGroups";
import { liveLineMenu } from "./menus";
import { openMenu } from "./contextMenu";
import { durationLabel } from "./previewModel";
import { aboutDetails, gitDetails, homePath, hoverAgentLines, hoverAppLines, problemLines, rowGroups, type Detail, type Line } from "./rowModel";
import { useStore } from "./store";
import type { Worktree } from "./types";
import { LineView, RowMark } from "./WorktreeLines";
import { useRowInput } from "./rowInput";
import "./styles/previews.css";

function Details({ rows }: { rows: Detail[] }) {
  return (
    <div className="wt-hover-kv">
      {rows.map((r) => (
        <Fragment key={r.key}>
          <span className="wt-hover-k">{r.key}</span>
          <span className="wt-hover-v">
            {r.facts.map((f, i) => (
              <Fragment key={i}>
                {i > 0 && " "}
                <span className={f.tone && `wt-tone-${f.tone}`}>{f.text}</span>
              </Fragment>
            ))}
          </span>
        </Fragment>
      ))}
    </div>
  );
}

function Section({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <div className="wt-hover-sec">
      {title && <div className="wt-hover-title">{title}</div>}
      {children}
    </div>
  );
}

function Lines({ w, lines }: { w: Worktree; lines: Line[] }) {
  return (
    <div className="wt-hover-lines">
      {lines.map((line, i) => {
        const { paneId, url } = line;
        return (
          <span
            key={line.key}
            className={cx("wt-hover-line", !line.sub && i > 0 && "wt-hover-gap", paneId && "wt-hover-live", url && "wt-hover-url")}
            title={url && "click to open"}
            onClick={url ? () => openExternalUrl(url) : undefined}
            onContextMenu={paneId || url ? (e) => openMenu(e, liveLineMenu(w.id, { url, paneId }), "live line") : undefined}
          >
            <LineView line={line} meta />
            {paneId && (
              <button
                className="link wt-hover-kill"
                title="Kill the processes in this pane. The pane stays open."
                onClick={(e) => {
                  e.stopPropagation();
                  killPaneTree(paneId);
                }}
              >
                kill
              </button>
            )}
          </span>
        );
      })}
    </div>
  );
}

/** Everything the client knows about one worktree, for the hover card on a sidebar row or a rail square. */
export function WorktreePreview({ w }: { w: Worktree }) {
  const input = useRowInput(w);
  const links = useStore((s) => worktreeLinks(s, w));
  const now = Date.now();
  const problems = problemLines(input);
  const agents = hoverAgentLines(input, now);
  const apps = hoverAppLines(input.apps, now);
  return (
    <div className="wt-hover">
      <div className="wt-hover-head">
        <span className="wt-mcell"><RowMark w={w} input={input} groups={rowGroups(input)} /></span>
        <span className="wt-hover-name">
          {w.name}
          {w.is_main && <Star className="wt-main-star" aria-label="main worktree" />}
        </span>
        <span className="wt-hover-when">{w.last_active_ms != null ? `${durationLabel(w.last_active_ms, now)} ago` : ""}</span>
        <span className="wt-hover-path">{homePath(w.path)}</span>
      </div>
      {problems.length > 0 && <Section title="problems"><Lines w={w} lines={problems} /></Section>}
      {agents.length > 0 && <Section title="agents"><Lines w={w} lines={agents} /></Section>}
      {apps.length > 0 && <Section title="apps"><Lines w={w} lines={apps} /></Section>}
      <Section title="git"><Details rows={gitDetails(w)} /></Section>
      {links.length > 0 && (
        <Section title="links">
          <LinkList groups={linkGroups(links)} now={now} />
        </Section>
      )}
      <Section><Details rows={aboutDetails(w, now)} /></Section>
    </div>
  );
}
