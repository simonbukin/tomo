import { byManualOrder } from "./order";
import { chipMatches, groupLabel, groupSpaces, sortedBy, type HomeContext } from "./homeQuery";
import { machineOf } from "./spaces";
import type { HomeChip, HomeGroup, Id, SidebarSort, Worktree } from "./types";

/**
 * One section of the sidebar under its head. A machine section carries its machine, `null` for this Mac; a section of
 * another grouping has none. The one section of no grouping has an empty label and no head.
 */
export interface SpaceSection {
  key: string;
  label: string;
  machine?: string | null;
  spaces: Worktree[];
}

/**
 * The sidebar, top to bottom: the spaces that need you, the pinned spaces, then the sections of the grouping. Each
 * space shows once, except under the tag grouping, where a space with two tags shows under both.
 */
export interface SidebarList {
  needs: Worktree[];
  pinned: Worktree[];
  groups: SpaceSection[];
}

export interface SidebarOptions {
  sort: SidebarSort;
  /** Space ids in the order that the person dragged them, by section key. */
  manualOrder: Readonly<Record<string, Id[]>>;
  /** Pinned space ids, in the order that the person pinned or dragged them. */
  pinned: readonly Id[];
  /** The names of the other machines, in sidebar order. */
  machines: readonly string[];
  /** Repositories whose spaces the sidebar leaves out. */
  hiddenRepos: readonly Id[];
  group: HomeGroup;
  chips: readonly HomeChip[];
  showMain: boolean;
  /** The spaces that need you go in the Inbox above everything, and pinned spaces in Pinned. Off, they stay in their sections. */
  inboxOnTop: boolean;
  pinnedOnTop: boolean;
}

/** The key of a machine's section and of its manual order. `null` is this Mac. */
export const orderKey = (machine: string | null): string => `machine:${machine ?? ""}`;

/** The pinned list is its own manual order. */
export const PINNED_KEY = "pinned";

const sectionKey = (group: HomeGroup, key: string): string => `${group}:${key}`;

/**
 * The manual order of one section. A machine order saved before the sidebar was flat was kept per repository: the
 * repositories' orders one after the other keep most of what the person dragged.
 */
const manualIds = (o: SidebarOptions, key: string): Id[] => o.manualOrder[key] ?? (o.group === "machine" ? Object.values(o.manualOrder).flat() : []);

const hidden = (w: Worktree, o: SidebarOptions): boolean => w.kind !== "loose" && o.hiddenRepos.includes(w.repo_id);

const pinnedOrder = (list: Worktree[], sort: SidebarSort, ctx: HomeContext, o: SidebarOptions): Worktree[] =>
  sort === "manual" ? byManualOrder(list, [...o.pinned], (w) => w.id) : sortedBy(list, sort, ctx, []);

function sections(spaces: readonly Worktree[], ctx: HomeContext, o: SidebarOptions): SpaceSection[] {
  const sorted = (key: string, list: Worktree[]) => sortedBy(list, o.sort, ctx, manualIds(o, key));
  if (o.group === "machine") {
    return [null, ...o.machines].map((machine) => ({ key: orderKey(machine), label: machine ?? "This Mac", machine, spaces: sorted(orderKey(machine), spaces.filter((w) => machineOf(w.id) === machine)) }));
  }
  return groupSpaces(spaces, o.group, ctx).map((g) => ({ key: sectionKey(o.group, g.key), label: o.group === "none" ? "" : groupLabel(g.key, o.group), spaces: sorted(sectionKey(o.group, g.key), g.items) }));
}

/** Arranges the open spaces. `needs` comes from `needsYou`, already in its own order. */
export function sidebarList(open: readonly Worktree[], needs: readonly Worktree[], ctx: HomeContext, o: SidebarOptions): SidebarList {
  const passes = (w: Worktree) => !hidden(w, o) && (o.showMain || !w.is_main) && o.chips.every((c) => chipMatches(w, c, ctx));
  const inbox = o.inboxOnTop ? needs.filter(passes) : [];
  const rest = open.filter((w) => passes(w) && !inbox.some((n) => n.id === w.id));
  const isPinned = (w: Worktree) => o.pinnedOnTop && o.pinned.includes(w.id);
  return { needs: inbox, pinned: pinnedOrder(rest.filter(isPinned), o.sort, ctx, o), groups: sections(rest.filter((w) => !isPinned(w)), ctx, o) };
}

/** Every space in sidebar order, once. The rail and the next and previous space keys use this order. */
export const flatSpaces = (list: SidebarList): Worktree[] =>
  [...list.needs, ...list.pinned, ...list.groups.flatMap((g) => g.spaces)].filter((w, i, all) => all.findIndex((x) => x.id === w.id) === i);

/** True when the list shows a space of the machine anywhere: in the Inbox, in Pinned, or in a section. */
export const hasSpacesOn = (list: SidebarList, machine: string | null): boolean => flatSpaces(list).some((w) => machineOf(w.id) === machine);

/** The machine heads show only when there is another machine. Then this Mac has a head too. */
export const showMachineHeads = (list: SidebarList): boolean => list.groups.filter((g) => g.machine !== undefined).length > 1;

/**
 * The list that the person sees while the pointer holds it: each space stays where it was, in the same section, with
 * its new data. A space that is gone leaves, and a new space goes to the end of its own section. The rest moves when
 * the hold ends.
 */
export function heldList(shown: SidebarList, live: SidebarList): SidebarList {
  const now = new Map(flatSpaces(live).map((w) => [w.id, w]));
  const before = new Set(flatSpaces(shown).map((w) => w.id));
  const keep = (old: readonly Worktree[], fresh: readonly Worktree[]): Worktree[] => [...old.flatMap((w) => now.get(w.id) ?? []), ...fresh.filter((w) => !before.has(w.id))];
  const liveOf = (key: string) => live.groups.find((g) => g.key === key);
  const kept = shown.groups.map((g) => ({ ...(liveOf(g.key) ?? g), spaces: keep(g.spaces, liveOf(g.key)?.spaces ?? []) }));
  const added = live.groups.filter((g) => !shown.groups.some((x) => x.key === g.key)).map((g) => ({ ...g, spaces: keep([], g.spaces) }));
  return {
    needs: keep(shown.needs, live.needs),
    pinned: keep(shown.pinned, live.pinned),
    groups: [...kept, ...added].filter((g) => g.spaces.length > 0 || g.machine !== undefined),
  };
}
