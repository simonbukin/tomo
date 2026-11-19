import { Check } from "lucide-react";
import { useState } from "react";
import { resolveCheckpoint } from "./actions";
import { encodeBase64, rpc } from "./api";
import { changesOrNone, markSeen, noteInput, seenOf } from "./changes";
import { seenText, splitPath, takesNote, totals } from "./changesModel";
import { Button, Tooltip } from "./components/ui";
import { openDiff } from "./editor/editor";
import { ProcessIcon } from "./ProcessIcon";
import { ago } from "./previewModel";
import { InspectorSection } from "./sections";
import { machineOf } from "./spaces";
import { StateMark } from "./StateMark";
import { failToast, useStore, type State } from "./store";
import type { AttentionItem, Worktree } from "./types";

const agentTakesNote = (s: State, paneId: string): boolean => {
  const machine = machineOf(paneId);
  return takesNote({
    pane: s.panes[paneId] ?? null,
    agent: s.agents[paneId] ?? s.panes[paneId]?.agent ?? null,
    daemonUp: s.connected,
    machine: machine ? (s.machines.find((m) => m.name === machine)?.state ?? "removed") : null,
  });
};

/**
 * An agent asked for a review: who and when, its message, the changed files with the ones already opened ticked, a
 * note back to it, and Discard, Send note and Accept. Accept is the only filled button.
 */
export function ReviewSection({ worktree: w, item }: { worktree: Worktree; item: AttentionItem }) {
  const files = useStore((s) => changesOrNone(s, w.id));
  const seen = useStore((s) => seenOf(s, item.id));
  const agentListens = useStore((s) => !!item.pane_id && agentTakesNote(s, item.pane_id));
  const [note, setNote] = useState("");
  const agent = item.agent_kind ?? "agent";
  const { insertions, deletions } = totals(files);
  const open = (path: string) => {
    markSeen(item.id, path);
    void openDiff(w.id, path);
  };
  const send = () => {
    if (!item.pane_id || !note.trim() || !agentListens) return;
    rpc("pane_send", { pane_id: item.pane_id, data_base64: encodeBase64(noteInput(note)) })
      .then(() => setNote(""))
      .catch(failToast(`Could not send the note to ${agent}`));
  };
  return (
    <InspectorSection id="review" title="Review" value={<StateMark mark="needs" title={`${agent} asks for a review`} />} className="review-section">
      <div className="review-who">
        <ProcessIcon agent={item.agent_kind} size={12} />
        <span className="review-ask">{agent} asks for a review</span>
        <span className="review-when">{ago(item.created_at_ms)}</span>
      </div>
      <p className="review-message">{item.message}</p>
      <div className="review-counts">
        <span className="ins">+{insertions}</span>
        <span className="del">−{deletions}</span>
        <span className="review-seen">{seenText(files, seen)}</span>
      </div>
      <div className="review-files">
        {files.map((f) => {
          const read = seen.includes(f.path);
          return (
            <Tooltip key={f.path} content={<span className="mono">{f.path}</span>} side="left">
              <button type="button" className="review-file" data-seen={read || undefined} onClick={() => open(f.path)}>
                <span className="review-tick">{read ? <Check className="icon" aria-label="seen" /> : <span className="review-dot" />}</span>
                <span className="review-name">{splitPath(f.path).name}</span>
                <span className="panel-counts">
                  {f.insertions > 0 && <span className="ins">+{f.insertions}</span>}
                  {f.deletions > 0 && <span className="del">−{f.deletions}</span>}
                </span>
              </button>
            </Tooltip>
          );
        })}
      </div>
      <textarea className="review-note" value={note} placeholder={`Note for ${agent}`} rows={3} onChange={(e) => setNote(e.target.value)} onKeyDown={(e) => e.key === "Enter" && (e.metaKey || e.ctrlKey) && send()} />
      <div className="review-actions">
        <Tooltip content="Close the review request. The files stay as they are.">
          <Button variant="ghost" className="review-discard" onClick={() => resolveCheckpoint(item.id)}>Discard</Button>
        </Tooltip>
        <Button variant="subtle" disabled={!note.trim() || !agentListens} onClick={send}>Send note</Button>
        <Button variant="default" onClick={() => resolveCheckpoint(item.id)}>Accept</Button>
      </div>
    </InspectorSection>
  );
}
