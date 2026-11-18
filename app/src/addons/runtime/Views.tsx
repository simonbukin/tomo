import { ArrowUpRight, Radio } from "lucide-react";
import { Button, HoverCard, IconButton, Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "../../components/ui";
import type { PortForward, RuntimeEndpoint } from "../../generated";
import { openMenu } from "../../contextMenu";
import { durationLabel } from "../../previewModel";
import { InspectorSection } from "../../sections";
import { machineOf } from "../../spaces";
import { useStore } from "../../store";
import type { Id, Worktree } from "../../types";
import type { SourceMarkProps, TopbarProps } from "../types";
import { endpointMenu, openEndpoint, openLabel, stopForward } from "./commands";
import { byRank, endpointLabel, endpointSummary, forwardOf, forwardText, httpEndpoints, isRemote, ofSource, servesPage, strayForwards } from "./model";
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
        {endpointSummary(e)} · {e.process} · pid {e.pid}
      </div>
      <div className="muted">up {durationLabel(e.discovered_at_ms)}</div>
    </div>
  );
}

/** A port of another machine: where its forward is, and the actions that open it here and stop the forward. */
function ForwardLine({ endpoint: e }: { endpoint: RuntimeEndpoint }) {
  const forward = useStore((s) => forwardOf(s, e));
  return (
    <div className="runtime-forward">
      <span className={forward?.state === "failed" ? "runtime-failed" : "muted"}>{forwardText(forward)}</span>
      {e.protocol !== "tcp" && (
        <Button size="sm" onClick={openEndpoint(e)}>
          {openLabel(e)}
        </Button>
      )}
      {forward && (
        <Button size="sm" onClick={stopForward(e)}>
          stop forward
        </Button>
      )}
    </div>
  );
}

/** One row for each port, pages first. A port of another machine has its forward on a second line. */
function EndpointRows({ worktreeId, endpoints }: { worktreeId: Id; endpoints: RuntimeEndpoint[] }) {
  return byRank(endpoints).map((e) => (
    <div key={e.id} className="runtime-entry" onContextMenu={(ev) => openMenu(ev, endpointMenu(worktreeId, e), "endpoint")}>
      <div className="runtime-row">
        <span className="runtime-label">{endpointLabel(e)}</span>
        <span className="mono">:{e.port}</span>
        <span className={servesPage(e) ? "mono" : "mono muted"}>{endpointSummary(e)}</span>
        {e.protocol === "tcp" || isRemote(e) ? <span /> : <Button size="sm" onClick={openEndpoint(e)}>open</Button>}
      </div>
      {isRemote(e) && <ForwardLine endpoint={e} />}
    </div>
  ));
}

/** The port map of a worktree in its top bar: every listening port, pages first. It renders nothing while the worktree has no endpoint. */
export function RuntimePopover({ worktree: w }: TopbarProps) {
  const endpoints = useStore((s) => endpointsOf(s, w.id));
  if (endpoints.length === 0) return null;
  return (
    <Popover>
      <PopoverTrigger render={<IconButton label="Ports" />}>
        <Radio className="icon" />
      </PopoverTrigger>
      <PopoverContent align="end">
        <PopoverTitle>ports</PopoverTitle>
        <EndpointRows worktreeId={w.id} endpoints={endpoints} />
      </PopoverContent>
    </Popover>
  );
}

/** A forward whose port has no endpoint now: its state, and the action that stops it and frees the port here. */
function StrayForwardRows({ forwards }: { forwards: PortForward[] }) {
  return forwards.map((f) => (
    <div key={`${f.machine}:${f.remote_port}`} className="runtime-entry">
      <div className="runtime-row">
        <span className="runtime-label muted">nothing listens</span>
        <span className="mono">:{f.remote_port}</span>
        <span className="mono muted">{f.machine}</span>
        <span />
      </div>
      <div className="runtime-forward">
        <span className={f.state === "failed" ? "runtime-failed" : "muted"}>{forwardText(f)}</span>
        <Button size="sm" onClick={stopForward({ worktree_id: f.worktree_id, port: f.remote_port })}>
          stop forward
        </Button>
      </div>
    </div>
  ));
}

/** The ports of a worktree in the inspector, with the same rows and menu as the top bar, then each forward of the space that has no port now. */
export function PortsSection({ worktree: w }: { worktree: Worktree }) {
  const endpoints = useStore((s) => endpointsOf(s, w.id));
  const stray = useStore((s) => strayForwards(forwardsOf(s), endpointsOf(s, w.id), w.id));
  const count = endpoints.length + stray.length;
  return (
    <InspectorSection id="ports" control={count > 0 ? <span className="right">{count}</span> : undefined}>
      {endpoints.length > 0 && <EndpointRows worktreeId={w.id} endpoints={endpoints} />}
      <StrayForwardRows forwards={stray} />
      {count === 0 && <div className="muted">no ports</div>}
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
