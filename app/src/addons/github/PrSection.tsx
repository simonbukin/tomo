import { ArrowUpRight, Check, Circle, X } from "lucide-react";
import { everyWhileVisible } from "../../everyWhileVisible";
import { useEffect } from "react";
import { openExternalUrl } from "../../actions";
import { rpcParsed } from "../../api";
import { Tooltip } from "../../components/ui";
import { prStatusResultSchema } from "../../schemas";
import { InspectorSection } from "../../sections";
import { failQuietly, useStore } from "../../store";
import type { Worktree } from "../../types";
import { prHead, prLines } from "./model";
import { prStatusOf, setPrStatus } from "./state";

const PR_POLL_MS = 120_000;

const LINE_ICON = { needs: Circle, failed: X, done: Check, quiet: Circle } as const;

/** The pull request of the branch: its next step in the head, then the title, the review and the checks. */
export function PrSection({ worktree: w }: { worktree: Worktree }) {
  const status = useStore((s) => prStatusOf(s, w.id));
  useEffect(() => {
    if (!w.exists) return;
    const load = () => rpcParsed("pr_status", prStatusResultSchema, { worktree_id: w.id }).then((r) => setPrStatus(w.id, r)).catch(failQuietly("pr_status"));
    return everyWhileVisible(load, PR_POLL_MS);
  }, [w.id, w.branch, w.exists]);
  const pr = status?.pr ?? null;
  const head = pr ? prHead(pr) : null;
  const lines = pr ? prLines(pr) : [];
  const Icon = head?.icon;
  const value =
    head && Icon ? (
      <Tooltip content={[head.text, ...lines.map((l) => l.text)].join(", ")}>
        <span className="pr-head" data-tone={head.tone}>
          <Icon className="icon" aria-hidden />
          {head.text}
        </span>
      </Tooltip>
    ) : status ? (
      <span className="panel-dim">none</span>
    ) : null;
  return (
    <InspectorSection id="pr" value={value}>
      {pr ? (
        <>
          <a className="pr-title" href={pr.url} onClick={(e) => (e.preventDefault(), openExternalUrl(pr.url))}>
            {pr.title} <span className="pr-number">#{pr.number}</span>
            <ArrowUpRight className="icon pr-out" aria-label="opens GitHub" />
          </a>
          {lines.map((l) => {
            const LineIcon = LINE_ICON[l.tone];
            return (
              <div key={l.text} className="pr-line" data-tone={l.tone}>
                <LineIcon className="icon" aria-hidden />
                <span>{l.text}</span>
              </div>
            );
          })}
        </>
      ) : (
        <p className="panel-empty">{status?.available === false ? status.reason : status ? "No pull request for this branch" : "Checking GitHub"}</p>
      )}
    </InspectorSection>
  );
}
