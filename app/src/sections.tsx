import { track } from "./insights";
import { ChevronRight } from "lucide-react";
import { createContext, useContext, type ReactNode } from "react";
import { sectionOpen, toggledSections, type ReviewFocus } from "./sectionState";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "./components/ui";
import { getState, setUi, useStore } from "./store";
import type { RightSection } from "./types";
import { railSections } from "./rail";

export const ReviewFocusContext = createContext<ReviewFocus | null>(null);

function toggleSection(id: RightSection, open: boolean, focus: ReviewFocus | null): void {
  track("inspector.section", { section: id, open });
  if (focus) return focus.toggle(id, open);
  setUi({ closedSections: toggledSections(getState().ui.closedSections, id, open) });
}

/**
 * One section of the right panel: a full-width head with a rule above it, the title on the left, one value and the
 * chevron on the right, so a closed section still says what matters. Heads and content share one left edge.
 */
export function InspectorSection({ id, title, value, className, children }: { id: RightSection; title?: string; value?: ReactNode; className?: string; children: ReactNode }) {
  const focus = useContext(ReviewFocusContext);
  const open = useStore((s) => sectionOpen(id, s.ui.closedSections, focus));
  const label = title ?? railSections().find((x) => x.id === id)?.label ?? id;
  return (
    <Collapsible open={open} onOpenChange={(next) => toggleSection(id, next, focus)} className="panel-fold">
      <section className={className ? `panel-section ${className}` : "panel-section"} data-section={id} data-open={open}>
        <CollapsibleTrigger className="panel-head">
          <span className="panel-head-title">{label}</span>
          {value != null && <span className="panel-head-value">{value}</span>}
          <ChevronRight className="icon panel-chevron" aria-hidden />
        </CollapsibleTrigger>
        <CollapsiblePanel className="panel-body">{children}</CollapsiblePanel>
      </section>
    </Collapsible>
  );
}
