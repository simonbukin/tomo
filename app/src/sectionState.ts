import type { RightSection } from "./types";

/**
 * While an agent waits for a review, the Review section is on top and every other section is closed. The person can
 * still open one: `opened` holds those for this review only, so their saved choices stay as they were.
 */
export interface ReviewFocus {
  opened: readonly RightSection[];
  toggle: (id: RightSection, open: boolean) => void;
}

/** Whether a section is open: the person's saved choice, or during a review only what they opened for it. */
export const sectionOpen = (id: RightSection, closed: readonly RightSection[], focus: Pick<ReviewFocus, "opened"> | null): boolean =>
  focus ? id === "review" || focus.opened.includes(id) : !closed.includes(id);

/** The saved closed list after a person opens or closes a section. */
export const toggledSections = (closed: readonly RightSection[], id: RightSection, open: boolean): RightSection[] =>
  open ? closed.filter((x) => x !== id) : [...new Set([...closed, id])];
