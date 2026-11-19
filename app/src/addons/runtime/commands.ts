import type { MenuItem } from "../../components/ui";
import { rpc } from "../../api";
import type { PortForwarded, RuntimeEndpoint } from "../../generated";
import type { PaletteEntry } from "../../paletteModel";
import { failToast, getState, type State } from "../../store";
import type { Id, Worktree } from "../../types";
import { sourceOwner } from "../index";
import type { SourceKey, SourceMenu } from "../types";
import { directUrl, endpointLabel, endpointLink, endpointUrl, forwardOf, httpEndpoints, isRemote, ofSource } from "./model";
import { endpointsOf } from "./state";

const sep: MenuItem = { separator: true };

// The store loads this module through addons/index.ts, and actions.ts loads the store: a lazy import keeps that cycle out of module start.
const withActions = (run: (a: typeof import("../../actions")) => unknown) => () => void import("../../actions").then(run);

export const openIn = (url: string) => withActions((a) => a.openExternalUrl(url));

const portOf = (p: { worktree_id: Id; port: number }) => ({ worktree_id: p.worktree_id, port: p.port });

/** Forwards the port of another machine to this Mac, then opens it here. */
const openOnThisMac = (e: RuntimeEndpoint) => () =>
  void rpc<PortForwarded>("port_forward", portOf(e))
    .then(({ url }) => openIn(url)())
    .catch(failToast(`Could not forward port ${e.port}`));

/** Opens the endpoint on this Mac: its own address, or a forward for a port of another machine. */
export const openEndpoint = (e: RuntimeEndpoint): (() => void) => (isRemote(e) ? openOnThisMac(e) : openIn(endpointUrl(e)));

export const stopForward = (p: { worktree_id: Id; port: number }) => () => void rpc("port_unforward", portOf(p)).catch(failToast(`Could not stop the forward of port ${p.port}`));

export const openLabel = (e: RuntimeEndpoint): string => (isRemote(e) ? "open on this Mac" : "open");

function copyMenu(entries: [what: string, value: string | null, label: string][]): MenuItem {
  const items = entries.flatMap(([what, value, label]): MenuItem[] => (value ? [{ label, run: withActions((a) => a.copyText(value, what)) }] : []));
  return { label: "copy", disabled: items.length === 0, submenu: items };
}

export function endpointMenu(worktreeId: Id, e: RuntimeEndpoint, s: State = getState()): MenuItem[] {
  const http = e.protocol !== "tcp";
  const pane = e.pane_id ? s.panes[e.pane_id] : undefined;
  const source = e.source;
  const owner = source ? sourceOwner(source.kind) : null;
  const ownerItems: MenuItem[] = owner && source ? [{ label: "restart", run: () => owner.restart(worktreeId, source.id) }, { label: "stop", danger: true, run: () => owner.stop(worktreeId, source.id) }] : [];
  const forwardItems: MenuItem[] = forwardOf(s, e) ? [{ label: "stop forward", run: stopForward(e) }] : [];
  return [
    { label: openLabel(e), disabled: !http, run: () => http && openEndpoint(e)() },
    ...forwardItems,
    { label: "focus logs", disabled: !pane, run: withActions((a) => pane && a.focusPane(pane.id)) },
    ...ownerItems,
    sep,
    copyMenu([
      ["URL", http ? endpointLink(s, e) : null, "url"],
      ["Address", http ? directUrl(s, e) : null, "direct address"],
      ["Port", String(e.port), "port"],
    ]),
  ];
}

/** Open and copy for the HTTP endpoints of one pane source, for the menu of its owner. */
export function sourceItems(worktreeId: Id, source: SourceKey, s: State): SourceMenu {
  const open = httpEndpoints(ofSource(endpointsOf(s, worktreeId), source));
  const at = (name: string, e: RuntimeEndpoint) => (open.length > 1 ? `${name} :${e.port}` : name);
  return {
    first: open.map((e) => ({ label: at(openLabel(e), e), run: openEndpoint(e) })),
    last: open.length ? [copyMenu(open.flatMap((e): [string, string | null, string][] => [["URL", endpointLink(s, e), at("url", e)], ["Port", String(e.port), at("port", e)]]))] : [],
  };
}

/** The HTTP endpoints that no pane source owns, at the top of the overflow menu. */
export function looseItems(w: Worktree, s: State): MenuItem[] {
  const loose = httpEndpoints(endpointsOf(s, w.id)).filter((e) => !e.source);
  return loose.length ? [{ label: "runtime", disabled: true }, ...loose.map((e) => ({ label: `${openLabel(e)} :${e.port} · ${e.process}`, run: openEndpoint(e) }))] : [];
}

export function paletteEntries(s: State, w: Worktree, context: boolean): PaletteEntry[] {
  return httpEndpoints(endpointsOf(s, w.id)).map((e) => ({
    key: `endpoint:${w.id}:${e.port}`,
    label: `${openLabel(e)} ${endpointLabel(e)} :${e.port}`,
    hint: `${w.name} · runtime`,
    context,
    run: openEndpoint(e),
  }));
}
