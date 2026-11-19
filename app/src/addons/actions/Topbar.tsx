import { actionSetSchema } from "../../schemas";
import { TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { rpcParsed } from "../../api";
import { ActionSlot } from "../../ActionSlot";
import { Button, IconButton, Popover, PopoverContent, PopoverTitle, PopoverTrigger, Tooltip } from "../../components/ui";
import { describeBinding } from "../../keys";
import { openMenu } from "../../contextMenu";
import { failQuietly, useStore } from "../../store";
import type { TopbarProps } from "../types";
import { actionCrashes, adoptedActionItems, buttonState, failedActionItems, idleActionItems, runningActionIds, runningActionItems, runWorktreeAction } from "./commands";
import { putActionSet, useActionSet } from "./state";

/**
 * The `show = "topbar"` actions. Each keeps one slot on its right for what it does or how its tab stands. An Action
 * whose package script already runs in another pane, for example a dev server that an agent started, counts as
 * running: a click shows that pane, and the menu cannot stop it, because the pane is not the Action's.
 */
export function ActionButtons({ worktree: w }: TopbarProps) {
  const set = useActionSet(w.id);
  useEffect(() => {
    if (set) return;
    rpcParsed("action_list", actionSetSchema, { worktree_id: w.id })
      .then(putActionSet)
      .catch(failQuietly("action_list"));
  }, [w.id, set === null]);
  const running = useStore((s) => runningActionIds(s, w.id));
  const crashes = useStore((s) => actionCrashes(s, w.id));
  const [starting, setStarting] = useState<readonly string[]>([]);
  const now = Date.now();
  const run = (id: string) => {
    setStarting((ids) => [...ids, id]);
    void runWorktreeAction(w.id, id).finally(() => setStarting((ids) => ids.filter((x) => x !== id)));
  };
  const topbar = (set?.actions ?? []).filter((a) => a.show === "topbar");
  return topbar.map((a) => {
    const adopted = !running.includes(a.id) && !!set?.adopted?.[a.id];
    const live = running.includes(a.id) || adopted;
    const crash = live ? undefined : crashes[a.id];
    const state = buttonState(a, { live, adopted, starting: starting.includes(a.id), crash }, now);
    const items = () => (adopted ? adoptedActionItems(w.id, a.id) : live ? runningActionItems(w.id, a.id) : crash ? failedActionItems(w.id, a, crash, Date.now()) : idleActionItems(w.id, a.id));
    const key = a.shortcut ? describeBinding(a.shortcut) : null;
    return (
      <Tooltip
        key={a.id}
        content={
          <span className="tip-row">
            {state.tip}
            {key && <kbd className="tip-kbd">{key}</kbd>}
          </span>
        }
      >
        <Button variant="subtle" size="sm" className="action-btn" data-slot={state.slot} aria-label={a.label} onClick={() => run(a.id)} onContextMenu={(e) => openMenu(e, items(), "action")}>
          {a.label}
          <ActionSlot kind={state.slot} />
        </Button>
      </Tooltip>
    );
  });
}

/** The problem in `.tomo.toml`, after the editor button. */
export function ActionWarning({ worktree: w }: TopbarProps) {
  const error = useActionSet(w.id)?.error;
  if (!error) return null;
  return (
    <Popover>
      <PopoverTrigger render={<IconButton label="Actions config problem" className="action-warn" />}>
        <TriangleAlert className="icon" />
      </PopoverTrigger>
      <PopoverContent align="end">
        <PopoverTitle>.tomo.toml</PopoverTitle>
        <pre>{error}</pre>
      </PopoverContent>
    </Popover>
  );
}
