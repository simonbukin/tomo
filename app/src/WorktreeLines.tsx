import { Fragment } from "react";
import { worktreeLinks } from "./addons";
import { cx } from "./components/ui";
import { GlyphText } from "./GlyphText";
import { ProcessIcon } from "./ProcessIcon";
import { linkGroups } from "./linkGroups";
import { agentTrees, leadLine, rowGroups, type Line, type RowGroups, type RowInput } from "./rowModel";
import { StateMark, WorktreeMark } from "./StateMark";
import { setRowError, useStore } from "./store";
import type { Worktree } from "./types";
import { useRowInput } from "./rowInput";

function LineText({ line }: { line: Line }) {
  return (
    <>
      {line.agent && <ProcessIcon agent={line.agent} size={11} className="wt-line-icon" />}
      {line.label && <b className="wt-line-label">{line.label}</b>}
      {line.kind && <span className="wt-line-kind">{line.kind}</span>}
      {line.text && line.ticker && (
        <span title={line.text}>
          <GlyphText className="wt-ticker" text={line.text} />
        </span>
      )}
      {line.text && !line.ticker && <span className={line.tone && `wt-tone-${line.tone}`}>{line.text}</span>}
    </>
  );
}

/** One 20px line: the mark in the mark column and the text on the text edge, or one level in for a subagent. */
export function LineView({ line, meta = false, dismiss }: { line: Line; meta?: boolean; dismiss?: () => void }) {
  const mark = <StateMark mark={line.mark} title={line.title} small={line.sub} />;
  const press = dismiss && {
    role: "button",
    tabIndex: 0,
    title: "click to dismiss",
    onClick: (e: React.MouseEvent) => {
      e.stopPropagation();
      dismiss();
    },
    onKeyDown: (e: React.KeyboardEvent) => e.key === "Enter" && dismiss(),
  };
  return (
    <span className={cx("wt-line", line.sub && "wt-line-sub", line.ticker && "wt-line-ticker")}>
      <span className="wt-mcell">{line.sub ? null : mark}</span>
      <span className="wt-line-text" {...press}>
        {line.sub ? (
          <>
            <span className="wt-smc">{mark}</span>
            <span>
              <LineText line={line} />
            </span>
          </>
        ) : (
          <LineText line={line} />
        )}
      </span>
      {meta && <span className="wt-line-meta">{line.meta}</span>}
    </span>
  );
}

/** The groups of a row in their fixed order: problems, agents with their subagents, apps. An empty group draws nothing. */
export function LineGroups({ w, groups, only }: { w: Worktree; groups: RowGroups; only?: readonly (keyof RowGroups)[] }) {
  const order = (only ?? (["problems", "agents", "apps"] as const)).filter((g) => groups[g].length > 0);
  return order.map((g) => (
    <span key={g} className={`wt-group wt-group-${g}`}>
      {groups[g].map((line) => <LineView key={line.key} line={line} dismiss={line.key === "row-error" ? () => setRowError(w.id, null) : undefined} />)}
    </span>
  ));
}

type RowLineKind = "problem" | "agent" | "sub" | "app";

function RowWords({ line }: { line: Line }) {
  return (
    <>
      {line.label && <b className="wt-l-label">{line.label}</b>}
      {line.text && line.ticker && (
        <span title={line.text}>
          <GlyphText className="wt-ticker" text={line.text} />
        </span>
      )}
      {line.text && !line.ticker && <span className={line.tone && `wt-tone-${line.tone}`}>{line.text}</span>}
    </>
  );
}

/**
 * One line of a sidebar row on the row's own grid: who in the lead column (the program icon of an agent), the words on
 * the one text edge, and the state mark in the trail column. A subagent's task sits behind a guide, one step in.
 */
function RowLine({ kind, line, folded = 0, last = false, dismiss }: { kind: RowLineKind; line: Line; folded?: number; last?: boolean; dismiss?: () => void }) {
  const press = dismiss && {
    role: "button",
    tabIndex: 0,
    title: "click to dismiss",
    onClick: (e: React.MouseEvent) => {
      e.stopPropagation();
      dismiss();
    },
    onKeyDown: (e: React.KeyboardEvent) => e.key === "Enter" && dismiss(),
  };
  return (
    <span className={cx("wt-l", `wt-l-${kind}`, line.ticker && "wt-line-ticker")} data-line={line.key}>
      <span className="wt-l-lead">{kind === "agent" && line.agent && <ProcessIcon agent={line.agent} size={12} className="wt-l-icon" />}</span>
      <span className="wt-l-text" {...press}>
        {kind === "sub" ? (
          <span className={cx("wt-l-tree", last && "wt-l-tree-last")}>
            <span className={line.tone && `wt-tone-${line.tone}`}>{line.text}</span>
          </span>
        ) : (
          <RowWords line={line} />
        )}
        {folded > 0 && <span className="wt-l-fold">{folded} {folded === 1 ? "subagent" : "subagents"}</span>}
      </span>
      <span className="wt-l-trail">
        <StateMark mark={line.mark} title={line.title} small={kind === "sub"} />
      </span>
    </span>
  );
}

/** The lines of a sidebar row: problems, agents with the subagents that the fold rule keeps, then apps. */
export function RowLines({ w, groups, open }: { w: Worktree; groups: RowGroups; open: boolean }) {
  return (
    <>
      {groups.problems.map((line) => (
        <RowLine key={line.key} kind="problem" line={line} dismiss={line.key === "row-error" ? () => setRowError(w.id, null) : undefined} />
      ))}
      {agentTrees(groups.agents, open).map(({ head, subs, folded }) => (
        <Fragment key={head.key}>
          <RowLine kind="agent" line={head} folded={folded} />
          {subs.map((line, i) => (
            <RowLine key={line.key} kind="sub" line={line} last={i === subs.length - 1} />
          ))}
        </Fragment>
      ))}
      {groups.apps.map((line) => (
        <RowLine key={line.key} kind="app" line={line} />
      ))}
    </>
  );
}

/** The mark of a row: a problem first, then the lead agent, then an app. An archived row has none. */
export function RowMark({ w, input, groups }: { w: Worktree; input: RowInput; groups: RowGroups }) {
  if (w.archived_at_ms) return null;
  const lead = leadLine(groups, input.agents.length > 0);
  return lead ? <StateMark mark={lead.mark} title={lead.title ?? lead.label} /> : <WorktreeMark w={w} />;
}

/** The lines of a worktree, for a surface that keeps its own outer layout, such as a Home card. */
export function WorktreeLines({ w, only }: { w: Worktree; only?: readonly (keyof RowGroups)[] }) {
  const groups = rowGroups(useRowInput(w));
  return <LineGroups w={w} groups={groups} only={only} />;
}

const STACK = 3;

/**
 * The links at the right of a name line: the icons of the newest tickets and pull requests, overlapped, then the
 * newest one's text and how many more there are. The hover card lists them all. With no addon there are none.
 */
export function WorktreeLinks({ w }: { w: Worktree }) {
  const links = useStore((s) => (w.archived_at_ms ? [] : worktreeLinks(s, w)));
  const groups = linkGroups(links);
  const lead = groups[0]?.head;
  if (!lead) return null;
  const title = groups.map(({ head }) => `${head.text} ${head.title}`).join("\n");
  return (
    <span className="wt-link" title={title}>
      <span className="wt-link-stack">
        {groups.slice(0, STACK).map(({ head: { id, icon: Icon, color } }, i) => (
          <Icon key={id} className="wt-link-icon" style={{ color, zIndex: STACK - i }} />
        ))}
      </span>
      {lead.text}
      {groups.length > 1 && <span className="wt-link-more">+{groups.length - 1}</span>}
    </span>
  );
}
