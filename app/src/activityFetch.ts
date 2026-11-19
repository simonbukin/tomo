import { mergeActivity } from "./activityModel";
import { rpcParsed } from "./api";
import { activityEventSchema } from "./schemas";
import { z } from "zod";
import { setState } from "./store";
import type { ActivityEvent } from "./types";

export const ACTIVITY_PAGE = 200;

function load(beforeMs: number | null): Promise<ActivityEvent[]> {
  return rpcParsed("activity_list", z.array(activityEventSchema), { limit: ACTIVITY_PAGE, before_ms: beforeMs, worktree_id: null, needs_me: false }).catch(() => []);
}

/** Loads one page of activity into the store and reports how many events arrived. */
export function fetchActivity(beforeMs: number | null): Promise<number> {
  return load(beforeMs).then((list) => {
    setState((s) => ({ activity: mergeActivity(s.activity, list) }));
    return list.length;
  });
}
