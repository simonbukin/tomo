import { track } from "./insights";
import { ChevronDown } from "lucide-react";
import type { ReactNode } from "react";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "./components/ui";
import type { InspectorSection } from "./addons/types";
import { getState, setUi, useStore } from "./store";
import type { RightSection } from "./types";
import { railSections } from "./rail";

function toggleSection(id: RightSection, open: boolean): void {
  track("inspector.section", { section: id, open });
  const folded = getState().ui.collapsedSections ?? [];
  setUi({ collapsedSections: open ? folded.filter((x) => x !== id) : [...new Set([...folded, id])] });
}

export function InspectorSection({ id, control, className, children }: { id: RightSection; control?: ReactNode; className?: string; children: ReactNode }) {
  const open = useStore((s) => !(s.ui.collapsedSections ?? []).includes(id));
  const section = railSections().find((x) => x.id === id);
  const Icon = section?.icon;
  return (
    <Collapsible open={open} onOpenChange={(next) => toggleSection(id, next)}>
      <section className={className ? `side-section ${className}` : "side-section"} data-section={id}>
        <div className="section-label">
          <CollapsibleTrigger className="section-fold">
            {Icon && <Icon className="icon" aria-hidden />}
            {section?.label.toLowerCase() ?? id}
          </CollapsibleTrigger>
          {control}
          <ChevronDown className="icon chevron" data-open={open} aria-hidden onClick={() => toggleSection(id, !open)} />
        </div>
        <CollapsiblePanel>{children}</CollapsiblePanel>
      </section>
    </Collapsible>
  );
}
