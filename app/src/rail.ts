import { Cpu, FileDiff, GitBranch, MessagesSquare, ScanEye } from "lucide-react";
import { needsMeItem } from "./activityModel";
import { gitMarkers, inspectorSections } from "./addons";
import type { InspectorSection } from "./addons/types";
import { GLYPH, type Status } from "./glyphs";
import type { State } from "./store";
import type { Worktree } from "./types";

/** News in one right panel section: the rail shows it as a small dot in the colour of `tone`, and `text` on hover. */
export interface RailMarker {
  glyph: string;
  tone: Status | "dirty";
  text: string;
}

export type RailSection = Omit<InspectorSection, "component">;

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

const reviewMarker = (s: State, w: Worktree): RailMarker | null => {
  const item = s.attention.find((a) => a.worktree_id === w.id && a.kind === "checkpoint" && needsMeItem(a, Object.values(s.agents)));
  return item ? { glyph: GLYPH.needs, tone: "needs", text: `${item.agent_kind ?? "an agent"} asks for a review` } : null;
};

const conflictMarker = (w: Worktree): RailMarker | null => (w.git?.conflicts ? { glyph: GLYPH.failed, tone: "failed", text: plural(w.git.conflicts, "conflict") } : null);

const changesMarker = (w: Worktree): RailMarker | null => {
  const n = (w.git?.files_changed ?? 0) + (w.git?.untracked ?? 0);
  return n > 0 ? { glyph: GLYPH.needs, tone: "dirty", text: `${plural(n, "file")} changed` } : null;
};

/** The review section is in the rail only while an agent waits for one. */
const REVIEW: RailSection = { id: "review", label: "Review", icon: ScanEye, marker: reviewMarker };

const BEFORE_ADDONS: readonly RailSection[] = [{ id: "git", label: "Git", icon: GitBranch, marker: (s, w) => gitMarkers(s, w) ?? conflictMarker(w) }];

const AFTER_ADDONS: readonly RailSection[] = [
  { id: "changes", label: "Changed files", icon: FileDiff, marker: (_, w) => changesMarker(w) },
  { id: "processes", label: "Processes", icon: Cpu },
  { id: "sessions", label: "Sessions", icon: MessagesSquare },
];

/** Every right panel section in panel order. The addon sections, such as Pull request and Ports, come after Git. */
export const railSections = (): RailSection[] => [REVIEW, ...BEFORE_ADDONS, ...inspectorSections(), ...AFTER_ADDONS];

/** The sections that the rail shows for a worktree: Review only while it waits. */
export const railSectionsFor = (s: State, w: Worktree): RailSection[] => railSections().filter((x) => x.id !== "review" || reviewMarker(s, w) !== null);

/** News per section, one dot each; the open panel has the detail. */
export function sectionMarkers(s: State, w: Worktree): Record<string, RailMarker> {
  return Object.fromEntries(
    railSections().flatMap((section) => {
      const marker = section.marker?.(s, w);
      return marker ? [[section.id, marker]] : [];
    }),
  );
}
