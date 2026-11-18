import { Puzzle } from "lucide-react";
import { lazy, type ComponentType } from "react";
import type { GlobalView, InspectorSection } from "../addons/types";
import type { State } from "../store";
import type { ModFile, Worktree } from "../types";
import type { ModMeta, Slot } from "./runtime";
import { enabledMods, metaOf } from "./state";

export const inSlot = (s: State, slot: Slot): { mod: ModFile; meta: ModMeta }[] =>
  enabledMods(s).flatMap((mod) => {
    const meta = metaOf(s, mod.name);
    return meta && meta.slot === slot ? [{ mod, meta }] : [];
  });

const pages = new Map<string, ComponentType>();
const sections = new Map<string, ComponentType<{ worktree: Worktree }>>();

/** The page of a mod, loaded on first use. One component for each name, so a re-render keeps the mod's page mounted. */
function page(name: string): ComponentType {
  const made = pages.get(name) ?? lazy(() => import("./slots").then((m) => ({ default: m.pageOf(name) })));
  pages.set(name, made);
  return made;
}

function section(name: string): ComponentType<{ worktree: Worktree }> {
  const made = sections.get(name) ?? lazy(() => import("./slots").then((m) => ({ default: m.sectionOf(name) })));
  sections.set(name, made);
  return made;
}

export const modViews = (s: State): GlobalView[] =>
  inSlot(s, "view").map(({ mod, meta }) => ({
    id: `mod-${mod.name}`,
    title: meta.title,
    label: meta.title,
    icon: Puzzle,
    component: page(mod.name),
    fallback: () => null,
    count: meta.counts ? (st: State) => st.modCounts[mod.name] ?? 0 : undefined,
  }));

export const modInspectorSections = (s: State): InspectorSection[] =>
  inSlot(s, "inspector").map(({ mod, meta }) => ({ id: `mod-${mod.name}`, label: meta.title, icon: Puzzle, component: section(mod.name) }));
