import { ArrowUpRight, GitCompareArrows } from "lucide-react";
import { copyText, openExternalUrl } from "./actions";
import type { WorktreeLink } from "./addons/types";
import type { MenuItem } from "./components/ui";
import { worktreeLinks } from "./addons";
import { openMenu } from "./contextMenu";
import { linkGroups } from "./linkGroups";
import { ProcessIcon } from "./ProcessIcon";
import { aheadBehind, cardAgentLines, cardGit, cardProblemLines, cleanWords, fileCount, placeLine, rowState, type CardLine } from "./rowModel";
import { useRowInput } from "./rowInput";
import { SpaceAvatar } from "./SpaceAvatar";
import { StateMark } from "./StateMark";
import { useRowLead, useTurnStart } from "./sidebarActions";
import { StateWordView } from "./SpaceRowParts";
import { useStore } from "./store";
import type { Worktree } from "./types";
import "./styles/previews.css";

function Fact({ line }: { line: CardLine }) {
  return (
    <div className="hc-line">
      <span className="hc-lead">{line.agent ? <ProcessIcon agent={line.agent} size={12} /> : <StateMark mark={line.mark} waking={line.waking} small />}</span>
      <span className="hc-text">
        {line.who && <span className="hc-who">{line.who} </span>}
        <span className={`word-${line.tone}`}>{line.words}</span>
      </span>
      {line.meta && <span className="hc-meta">{line.meta}</span>}
    </div>
  );
}

const linkMenu = (link: WorktreeLink): MenuItem[] => [
  ...(link.url ? [{ label: "Open", run: () => openExternalUrl(link.url!) }, { label: "Copy link", run: () => copyText(link.url!, "Link") }] : []),
  { label: `Copy ${link.text}`, run: () => copyText(link.text, link.text) },
];

function Group({ children }: { children: React.ReactNode }) {
  return <div className="hc-group">{children}</div>;
}

/**
 * The hover card of a space, for a sidebar row and a rail tile: one line per fact, in the order of the right panel.
 * Who and when, then the agents, then git, the links and the servers. A group with nothing in it does not show.
 */
export function WorktreePreview({ w }: { w: Worktree }) {
  const input = useRowInput(w);
  const lead = useRowLead(w);
  const links = useStore((s) => (w.archived_at_ms ? [] : worktreeLinks(s, w)));
  const repo = useStore((s) => s.repos.find((r) => r.id === w.repo_id)?.name);
  const turnStart = useTurnStart(lead);
  const now = Date.now();
  const state = rowState(w, lead, false, now, turnStart);
  const facts = [...cardProblemLines(input, now), ...cardAgentLines(input, now)];
  const git = cardGit(w);
  const groups = linkGroups(links);
  const ports = input.apps.filter((a) => a.url);
  const place = placeLine(w, repo);
  const archived = !!w.archived_at_ms;
  const clean = git && git.add === 0 && git.del === 0 && git.files === 0;
  return (
    <div className="wt-card">
      <div className="hc-group hc-head">
        <div className="hc-title">
          <SpaceAvatar w={w} />
          <span className="hc-name">{w.name}</span>
          <span className="hc-state">
            {state.mark && <StateMark mark={state.mark} waking={state.waking} small />}
            {state.word && <StateWordView word={state.word} />}
          </span>
        </div>
        {(place.where || archived) && <span className="hc-place">{[archived && "archived", place.where].filter(Boolean).join(", ")}</span>}
      </div>
      {facts.length > 0 && (
        <Group>
          {facts.map((line) => (
            <Fact key={line.key} line={line} />
          ))}
        </Group>
      )}
      {(git || groups.length > 0 || ports.length > 0) && (
        <Group>
          {git && (
            <div className="hc-line">
              <span className="hc-lead">
                <GitCompareArrows className="hc-icon" aria-hidden />
              </span>
              <span className="hc-text hc-mono">
                {clean ? (
                  <span className="word-quiet">{cleanWords(git)}</span>
                ) : (
                  <>
                    <span className="word-ok">+{git.add}</span> <span className="word-bad">−{git.del}</span>
                    <span className="word-quiet hc-files">{fileCount(git.files)}</span>
                  </>
                )}
              </span>
              {aheadBehind(git) && <span className="hc-meta hc-mono">{aheadBehind(git)}</span>}
            </div>
          )}
          {groups.map(({ head: l }) => (
            <a
              key={l.id}
              className="hc-line hc-link"
              href={l.url}
              title={l.title}
              onClick={(e) => {
                e.preventDefault();
                if (l.url) openExternalUrl(l.url);
              }}
              onContextMenu={(e) => openMenu(e, linkMenu(l), "link")}
            >
              <span className="hc-lead">
                <l.icon className="hc-icon" style={{ color: l.color }} />
              </span>
              <span className="hc-text">
                {l.title}
                {l.facts.map((f, i) => (
                  <span key={f.text} className={f.bad ? "word-bad" : "word-quiet"}>
                    {i === 0 ? " " : ", "}
                    {f.text}
                  </span>
                ))}
              </span>
              <span className="hc-meta">{l.text}</span>
            </a>
          ))}
          {ports.length > 0 && (
            <div className="hc-chips">
              {ports.map((a) => (
                <button key={a.id} type="button" className="hc-chip" title={a.full ?? a.url} onClick={() => openExternalUrl(a.url!)}>
                  <span className="hc-mono word-ok">{a.detail}</span>
                  {a.label}
                  <ArrowUpRight className="hc-chip-out" aria-hidden />
                </button>
              ))}
            </div>
          )}
        </Group>
      )}
    </div>
  );
}
