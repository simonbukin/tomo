import { ArrowUpRight, Radio } from "lucide-react";
import { HoverCard, IconButton, Popover, PopoverContent, PopoverTitle, PopoverTrigger, Tooltip } from "../../components/ui";
import type { PortForward, RuntimeEndpoint } from "../../generated";
import { openMenu } from "../../contextMenu";
import { durationLabel } from "../../previewModel";
import { InspectorSection } from "../../sections";
import { machineOf } from "../../spaces";
import { useStore } from "../../store";
import type { Id, Worktree } from "../../types";
import type { SourceMarkProps, TopbarProps } from "../types";
import { endpointMenu, openEndpoint, openIn, stopForward } from "./commands";
import { byRank, endpointLabel, endpointSummary, forwardOf, forwardText, httpEndpoints, ofSource, portLine, strayForwards, type PortAction } from "./model";
import { endpointsOf, forwardsOf } from "./state";

export function RuntimePreview({ endpoint: e, label }: { endpoint: RuntimeEndpoint; label: string }) {
  const forward = useStore((s) => forwardOf(s, e));
  const machine = machineOf(e.worktree_id);
  return (
    <div className="preview">
      <div className="preview-head">{label}</div>
      <div className="mono">
        {e.host}:{e.port}
        {machine && ` on ${machine}`}
      </div>
      {machine && <div className="muted">{forwardText(forward)}</div>}
      <div className="muted">
        {endpointSummary(e)}, {e.process}, pid {e.pid}
      </div>
      <div className="muted">up {durationLabel(e.discovered_at_ms)}</div>
    </div>
  );
}

/** The one action of a port row. Leaving Tomo shows ↗; a forward that has not reached this Mac says how it stands. */
function PortActionView({ endpoint: e, action }: { endpoint: RuntimeEndpoint; action: PortAction }) {
  if (action.kind === "open")
    return (
      <button type="button" className="port-open" onClick={openIn(action.url)}>
        Open <ArrowUpRight className="icon" aria-hidden />
      </button>
    );
  if (action.kind === "forward")
    return (
      <button type="button" className="port-open" onClick={openEndpoint(e)}>
        Forward
      </button>
    );
  if (action.kind === "connecting") return <span className="port-state" data-tone="needs">connecting</span>;
  if (action.kind === "failed")
    return (
      <Tooltip content={action.why}>
        <span className="port-state" data-tone="failed">failed</span>
      </Tooltip>
    );
  return <span className="port-state">tcp</span>;
}

/** One port: the number, what serves it, where when it is not this Mac, and one action. Right-click has the rest. */
function PortRow({ worktreeId, endpoint: e }: { worktreeId: Id; endpoint: RuntimeEndpoint }) {
  const line = useStore((s) => portLine(s, e));
  return (
    <div className="port-row" onContextMenu={(ev) => openMenu(ev, endpointMenu(worktreeId, e), "endpoint")}>
      <span className="port-number">{line.port}</span>
      <span className="port-what">
        <span className="port-label">{line.label}</span>
        {line.remote ? <span className="port-where"> on {line.remote.machine}{line.remote.forwarded ? ", forwarded" : ""}</span> : line.process && <span className="port-where"> {line.process}</span>}
      </span>
      <PortActionView endpoint={e} action={line.action} />
    </div>
  );
}

/** A forward that a space asked for whose port nobody serves yet, as a port row under the rule. */
function NobodyListens({ forwards }: { forwards: PortForward[] }) {
  return forwards.map((f) => (
    <div key={`${f.machine}:${f.remote_port}`} className="port-row port-silent">
      <span className="port-number">{f.remote_port}</span>
      <span className="port-what">
        <span className="port-label">Forwarded</span>
        <span className="port-where"> no server</span>
      </span>
      <Tooltip content={forwardText(f)}>
        <button type="button" className="port-stop" aria-label="Stop forward" onClick={stopForward({ worktree_id: f.worktree_id, port: f.remote_port })}>
          Stop
        </button>
      </Tooltip>
    </div>
  ));
}

/** The ports of a worktree in the top bar: every port, pages first, then the forwards nobody serves under a rule. */
export function RuntimePopover({ worktree: w }: TopbarProps) {
  const endpoints = useStore((s) => endpointsOf(s, w.id));
  const stray = useStore((s) => strayForwards(forwardsOf(s), endpointsOf(s, w.id), w.id));
  const name = w.metadata.display_name ?? w.name;
  if (endpoints.length === 0 && stray.length === 0) return null;
  return (
    <Popover>
      <PopoverTrigger render={<IconButton label={`Ports in ${name}`} />}>
        <Radio className="icon" />
      </PopoverTrigger>
      <PopoverContent align="end" className="ports-popover">
        <PopoverTitle className="ports-title">Ports in {name}</PopoverTitle>
        {byRank(endpoints).map((e) => <PortRow key={e.id} worktreeId={w.id} endpoint={e} />)}
        {stray.length > 0 && endpoints.length > 0 && <div className="ports-rule" />}
        <NobodyListens forwards={stray} />
      </PopoverContent>
    </Popover>
  );
}

/** The ports of a worktree in the right panel: the same rows as the top bar, with the count in the head. */
export function PortsSection({ worktree: w }: { worktree: Worktree }) {
  const endpoints = useStore((s) => endpointsOf(s, w.id));
  const stray = useStore((s) => strayForwards(forwardsOf(s), endpointsOf(s, w.id), w.id));
  return (
    <InspectorSection id="ports" value={endpoints.length}>
      {byRank(endpoints).map((e) => <PortRow key={e.id} worktreeId={w.id} endpoint={e} />)}
      {stray.length > 0 && endpoints.length > 0 && <div className="ports-rule" />}
      <NobodyListens forwards={stray} />
      {endpoints.length === 0 && stray.length === 0 && <p className="panel-empty">Nothing listens yet</p>}
    </InspectorSection>
  );
}

/** The arrow in the control of a pane source that serves HTTP. */
export function EndpointMark({ worktreeId, source }: SourceMarkProps) {
  const endpoint = useStore((s) => httpEndpoints(byRank(ofSource(endpointsOf(s, worktreeId), source)))[0] ?? null);
  if (!endpoint) return null;
  return (
    <HoverCard content={<RuntimePreview endpoint={endpoint} label={endpointLabel(endpoint)} />}>
      <span className="action-live">
        <ArrowUpRight className="icon" />
      </span>
    </HoverCard>
  );
}
