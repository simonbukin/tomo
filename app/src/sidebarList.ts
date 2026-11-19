import { byManualOrder } from "./order";
import { sortedBy, type QueryContext } from "./homeQuery";
import { machineOf } from "./spaces";
import type { Id, SidebarSort, Worktree } from "./types";

/** The open spaces of one machine. `null` is this Mac. */
export interface MachineSpaces {
  machine: string | null;
  spaces: Worktree[];
}

/**
 * The sidebar, top to bottom, one level deep: the spaces that need you, the pinned spaces, then the spaces of each
 * machine. Each space shows once. There is no fold and no repository head.
 */
export interface SidebarList {
  needs: Worktree[];
  pinned: Worktree[];
  machines: MachineSpaces[];
}

export interface SidebarOptions {
  sort: SidebarSort;
  /** Space ids in the order that the person dragged them, by `orderKey` of the machine. */
  manualOrder: Readonly<Record<string, Id[]>>;
  /** Pinned space ids, in the order that the person pinned or dragged them. */
  pinned: readonly Id[];
  /** The names of the other machines, in sidebar order. */
  machines: readonly string[];
  /** Repositories whose spaces the sidebar leaves out. */
  hiddenRepos: readonly Id[];
}

/** The key of a machine's manual order in `manualOrder`, and of its section. `null` is this Mac. */
export const orderKey = (machine: string | null): string => `machine:${machine ?? ""}`;

/** The pinned list is its own manual order. */
export const PINNED_KEY = "pinned";

/**
 * The manual order of one machine. An order saved before the sidebar was flat was kept per repository: the
 * repositories' orders one after the other keep most of what the person dragged.
 */
const manualIds = (o: SidebarOptions, machine: string | null): Id[] => o.manualOrder[orderKey(machine)] ?? Object.values(o.manualOrder).flat();

const hidden = (w: Worktree, o: SidebarOptions): boolean => w.kind !== "loose" && o.hiddenRepos.includes(w.repo_id);

const pinnedOrder = (list: Worktree[], sort: SidebarSort, ctx: QueryContext, o: SidebarOptions): Worktree[] =>
  sort === "manual" ? byManualOrder(list, [...o.pinned], (w) => w.id) : sortedBy(list, sort, ctx, []);

/** Arranges the open spaces. `needs` comes from `needsYou`, already in its own order. */
export function sidebarList(open: readonly Worktree[], needs: readonly Worktree[], ctx: QueryContext, o: SidebarOptions): SidebarList {
  const shown = open.filter((w) => !hidden(w, o) && !needs.some((n) => n.id === w.id));
  const isPinned = (w: Worktree) => o.pinned.includes(w.id);
  const machines = [null, ...o.machines].map((machine) => ({
    machine,
    spaces: sortedBy(shown.filter((w) => !isPinned(w) && machineOf(w.id) === machine), o.sort, ctx, manualIds(o, machine)),
  }));
  return { needs: [...needs], pinned: pinnedOrder(shown.filter(isPinned), o.sort, ctx, o), machines };
}

/** Every space in sidebar order. The rail and the next and previous space keys use this order. */
export const flatSpaces = (list: SidebarList): Worktree[] => [...list.needs, ...list.pinned, ...list.machines.flatMap((m) => m.spaces)];

/** True when the list shows a space of the machine anywhere: in the Inbox, in Pinned, or under the machine. */
export const hasSpacesOn = (list: SidebarList, machine: string | null): boolean => flatSpaces(list).some((w) => machineOf(w.id) === machine);

/** The machine heads show only when there is another machine. Then this Mac has a head too. */
export const showMachineHeads = (list: SidebarList): boolean => list.machines.length > 1;

/**
 * The list that the person sees while the pointer holds it: each space stays where it was, with its new data. A space
 * that is gone leaves, and a new space goes to the end of its own list. The rest moves when the hold ends.
 */
export function heldList(shown: SidebarList, live: SidebarList): SidebarList {
  const now = new Map(flatSpaces(live).map((w) => [w.id, w]));
  const before = new Set(flatSpaces(shown).map((w) => w.id));
  const keep = (old: readonly Worktree[], fresh: readonly Worktree[]): Worktree[] => [...old.flatMap((w) => now.get(w.id) ?? []), ...fresh.filter((w) => !before.has(w.id))];
  const shownOf = (machine: string | null) => shown.machines.find((m) => m.machine === machine)?.spaces ?? [];
  return {
    needs: keep(shown.needs, live.needs),
    pinned: keep(shown.pinned, live.pinned),
    machines: live.machines.map((m) => ({ machine: m.machine, spaces: keep(shownOf(m.machine), m.spaces) })),
  };
}
