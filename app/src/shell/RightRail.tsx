import { IconButton } from "../components/ui";
import { SidebarToggle } from "./TopStrip";
import { railSectionsFor, sectionMarkers } from "../rail";
import { getState, setUi, useStore } from "../store";
import type { RightSection, Worktree } from "../types";

/** Opens the panel at a section and opens that section, so a click on the rail always lands on what it showed. */
function openAt(id: RightSection): void {
  const closed = getState().ui.closedSections;
  setUi({ rightMode: "open", rightSection: id, closedSections: closed.filter((x) => x !== id) });
}

/** The collapsed right panel: one icon per section, with a small dot when the section has news. Hover says the line. */
export function RightRail({ worktree: w }: { worktree: Worktree }) {
  const sections = useStore((s) => railSectionsFor(s, w));
  const markers = useStore((s) => sectionMarkers(s, w));
  return (
    <nav className="rail rail-right" aria-label="Right panel">
      <div className="column-head rail-head" data-tauri-drag-region>
        <SidebarToggle side="right" mode="minimal" />
      </div>
      {sections.map(({ id, label, icon: Icon }) => {
        const marker = markers[id];
        return (
          <IconButton key={id} label={marker ? `${label}: ${marker.text}` : label} tooltipSide="left" tooltipDelay={0} className="rail-btn rail-section" onClick={() => openAt(id)}>
            <Icon className="icon" />
            {marker && <span className="rail-news" data-tone={marker.tone} aria-hidden />}
          </IconButton>
        );
      })}
    </nav>
  );
}
