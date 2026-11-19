import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MenuEntry, MenuItem } from "../../components/ui";
import type { ActivityEvent, AttentionItem, Pane, PortForward, RuntimeEndpoint, Snapshot, Tab, Worktree } from "../../generated";
import type { Frame } from "../../types";

vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => ({ isFocused: async () => true }) }));
vi.mock("../../api", async (importOriginal) => ({ ...(await importOriginal<typeof import("../../api")>()), rpc: vi.fn(() => Promise.resolve(null)) }));

const { WorktreeHeader } = await import("../../WorktreeHeader");
const { PaneLifeBar } = await import("../../PaneBar");
const { usePaneLife } = await import("../../usePaneLife");
const { overflowMenu } = await import("../../menus");
const { paletteEntries, worktreeChildren } = await import("../../paletteSources");
const { WorktreeLines } = await import("../../WorktreeLines");
const { WorktreePreview } = await import("../../WorktreePreview");
const { activityView } = await import("../../activityKinds");
const store = { ...(await import("../../store")), ...(await import("../../daemonSync")) };
const { byRank, endpointSummary, primaryEndpoint, servesPage } = await import("./model");

const worktree = { id: "w1", name: "aogashima", repo_id: "r1", path: "/src/aogashima", branch: "feat/x", head: "abc1234", detached: false, exists: true, archived_at_ms: null, archiving: false, is_main: false, git: null, metadata: { state: null, tags: [], project: null, display_name: null } } as unknown as Worktree;
const tab = { id: "t1", worktree_id: "w1", title: "one", position: 0, is_active: true, active_pane_id: "p1", layout: { type: "leaf", pane_id: "p1" } } as unknown as Tab;
const shell = { id: "p1", tab_id: "t1", worktree_id: "w1", title: "shell", user_title: null, live: true, exit_code: null, agent: null, kind: "terminal", url: null, action_id: null, source: null } as unknown as Pane;
const endpoint = (extra: Partial<RuntimeEndpoint>) => ({ id: "10:3000", worktree_id: "w1", pane_id: "p1", action_id: null, source: null, pid: 10, process: "node", protocol: "http", status: 200, probing: false, host: "localhost", port: 3000, label: null, discovered_at_ms: 0, ...extra }) as RuntimeEndpoint;
const app = endpoint({});
const db = endpoint({ id: "11:5432", pid: 11, process: "postgres", protocol: "tcp", status: null, port: 5432 });
const checkpoint = (url: string | null): AttentionItem => ({ id: "cp", worktree_id: "w1", pane_id: null, level: "attention", message: "look", created_at_ms: 1, viewed_at_ms: null, kind: "checkpoint", url, agent_kind: "claude", resolved_at_ms: null });

const labels = (items: MenuItem[]) => items.map((it) => ("separator" in it ? "—" : it.label));
const entry = (items: MenuItem[], label: string) => items.find((it): it is MenuEntry => !("separator" in it) && it.label === label)!;
const changed = (endpoints: RuntimeEndpoint[]) => act(() => store.applyFrame({ event: "endpoints_changed", data: { worktree_id: "w1", endpoints } } as unknown as Frame));
const snapshot = (endpoints: RuntimeEndpoint[]) =>
  ({ status: null, config: store.getState().config, repos: [], worktrees: [worktree], tabs: [tab], panes: [shell], agents: [], attention: [], resources: [], actions: [], endpoints, usage: [], ui_state: null }) as unknown as Snapshot;

const initial = store.getState();
beforeEach(() => {
  act(() => store.applySnapshot(snapshot([])));
  store.setState({
    ...initial,
    loaded: true,
    connected: true,
    worktrees: [worktree],
    tabs: { w1: [tab] },
    panes: { p1: shell },
    toasts: [],
    attention: [],
    resources: {},
    config: { keybindings: {}, editor_command: ["zed", "{path}"], states: [], notifications: { desktop: false, sounds: false }, resource_warning_bytes: 1000 } as never,
    ui: { ...initial.ui, view: "worktree", activeWorktreeId: "w1", paletteRecent: [] },
  });
});
afterEach(cleanup);

describe("runtime header popover", () => {
  it("appears from the snapshot after the editor button, lists each endpoint, and goes away when the list empties", async () => {
    act(() => store.applySnapshot(snapshot([app, db])));
    render(<WorktreeHeader worktree={worktree} />);
    expect(screen.getAllByRole("button").map((b) => b.getAttribute("aria-label") ?? b.textContent)).toEqual(["New tab", "Zed", "Finder", "Ports in aogashima", "More actions"]);
    await userEvent.setup().click(screen.getByRole("button", { name: "Ports in aogashima" }));
    await screen.findByText("Ports in aogashima");
    const rows = [...document.querySelectorAll(".port-row")];
    expect(rows.map((r) => [...r.children].map((c) => c.textContent))).toEqual([
      ["3000", "node", "Open "],
      ["5432", "postgres", "tcp"],
    ]);
    fireEvent.contextMenu(rows[0]);
    expect(labels(store.getState().menu!.items)).toEqual(["open", "focus logs", "—", "copy"]);
    expect(labels(entry(store.getState().menu!.items, "copy").submenu!)).toEqual(["url", "port"]);
    fireEvent.contextMenu(rows[1]);
    const tcp = store.getState().menu!.items;
    expect(entry(tcp, "open").disabled).toBe(true);
    expect(labels(entry(tcp, "copy").submenu!)).toEqual(["port"]);
    changed([]);
    expect(screen.queryByRole("button", { name: "Ports in aogashima" })).toBeNull();
  });
});

describe("runtime app lines", () => {
  it("gives a line for each HTTP port on a Home card, and a chip that opens it in the hover card", () => {
    act(() => store.setState({ worktrees: [worktree] }));
    changed([db, app]);
    const { container } = render(<WorktreeLines w={worktree} />);
    expect([...container.querySelectorAll(".wt-group-apps .wt-line-text")].map((l) => l.textContent)).toEqual(["node:3000"]);
    cleanup();
    render(<WorktreePreview w={worktree} />);
    const chip = document.querySelector(".hc-chip")!;
    expect(chip.textContent).toBe(":3000node");
    expect(chip).toHaveAttribute("title", "http://localhost:3000");
    changed([db]);
    expect(document.querySelector(".hc-chip")).toBeNull();
  });
});

describe("runtime palette and menus", () => {
  it("offers open for each HTTP endpoint in the palette context, and keeps a space's action list to its menu", () => {
    changed([app, db]);
    const context = paletteEntries(store.getState()).filter((e) => e.key.startsWith("endpoint:"));
    expect(context.map((e) => [e.key, e.label, e.hint, e.context])).toEqual([["endpoint:w1:3000", "open node :3000", "aogashima, runtime", true]]);
    expect(worktreeChildren(store.getState(), worktree).filter((e) => e.key.startsWith("endpoint:"))).toEqual([]);
  });

  it("lists endpoints that no pane source owns at the top of the overflow menu", () => {
    changed([app, db]);
    const menu = overflowMenu(worktree, store.getState());
    expect(labels(menu).slice(0, 4)).toEqual(["runtime", "open :3000, node", "—", "Pin"]);
    expect(entry(menu, "runtime").disabled).toBe(true);
    changed([]);
    expect(labels(overflowMenu(worktree, store.getState()))[0]).toBe("Pin");
  });
});

function CheckpointFoot() {
  const { life } = usePaneLife("p1", true);
  return life && <PaneLifeBar paneId="p1" life={life} />;
}

describe("runtime app link", () => {
  it("gives the checkpoint bar the first HTTP endpoint when the item has no url", () => {
    act(() => store.setState({ attention: [checkpoint(null)] }));
    const { rerender } = render(<CheckpointFoot />);
    expect(screen.getByText("the agent asks for a review")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Open app" })).toBeNull();
    changed([db, app]);
    rerender(<CheckpointFoot />);
    expect(screen.getByRole("button", { name: "Open app" })).toBeInTheDocument();
    changed([db]);
    act(() => store.setState({ attention: [checkpoint("http://localhost:9000")] }));
    rerender(<CheckpointFoot />);
    expect(screen.getByRole("button", { name: "Open app" })).toBeInTheDocument();
  });

  it("gives the checkpoint and endpoint Activity rows the same link", () => {
    const row = (kind: string) => ({ id: kind, kind, worktree_id: "w1", pane_id: null, payload: {} }) as unknown as ActivityEvent;
    expect(activityView("checkpoint_created").url!(row("checkpoint_created"), store.getState())).toBeNull();
    changed([db, app]);
    expect(activityView("checkpoint_created").url!(row("checkpoint_created"), store.getState())).toBe("http://localhost:3000");
    expect(activityView("endpoint_discovered").url!(row("endpoint_discovered"), store.getState())).toBe("http://localhost:3000");
  });
});

describe("port ranking", () => {
  const devtools = endpoint({ id: "12:4206", pid: 12, port: 4206, status: 404 });
  const next = endpoint({ id: "13:3379", pid: 13, port: 3379, status: 307 });
  const compiling = endpoint({ id: "14:3001", pid: 14, port: 3001, protocol: "tcp", status: null, probing: true });

  it("puts pages first, then other HTTP, then TCP, each by port", () => {
    expect(byRank([db, devtools, compiling, next]).map((e) => e.port)).toEqual([3379, 4206, 3001, 5432]);
    expect([next, devtools, compiling].map(servesPage)).toEqual([true, false, false]);
  });

  it("links the worktree to the page, not to a devtools port that answers 404", () => {
    changed([devtools, next]);
    expect(primaryEndpoint(store.getState(), "w1")?.port).toBe(3379);
  });

  it("says what each port serves, and that a port is still being checked", () => {
    expect([next, devtools, compiling, db].map(endpointSummary)).toEqual(["page 307", "http 404", "checking", "tcp"]);
  });
});

const { PortsSection, RuntimePopover } = await import("./Views");
const { endpointMenu } = await import("./commands");
const { appUrl, directUrl, forwardText, targetHost } = await import("./model");
const { appLines } = await import("./apps");
const { rpc } = await import("../../api");

describe("a port of another machine", () => {
  const there = { ...worktree, id: "studio/w2", name: "far" } as Worktree;
  const vite = endpoint({ id: "studio/20:5173", worktree_id: "studio/w2", pane_id: null, pid: 20, port: 5173, host: "127.0.0.1", all_interfaces: false });
  const next = endpoint({ id: "studio/21:3000", worktree_id: "studio/w2", pane_id: null, pid: 21, port: 3000, host: "localhost", all_interfaces: true });
  const forward = (state: PortForward["state"], local: number | null): PortForward => ({ machine: "studio", worktree_id: "studio/w2", remote_port: 5173, local_port: local, state, via: "line", problem: null, url: state === "on" ? `http://localhost:${local}` : null });
  const ports = (forwards: PortForward[]) => act(() => store.applyFrame({ event: "ports_changed", data: { forwards } } as unknown as Frame));
  const farChanged = (endpoints: RuntimeEndpoint[]) => act(() => store.applyFrame({ event: "endpoints_changed", data: { worktree_id: "studio/w2", endpoints } } as unknown as Frame));
  beforeEach(() => store.setState({ machines: [{ name: "studio", target: "me@studio.tail.ts.net", state: "connected", problem: null, host_name: null, version: null }] }));

  it("never links to localhost of this Mac before a forward, and links to the forward when it is on", () => {
    farChanged([vite]);
    ports([]);
    expect(appUrl(store.getState(), "studio/w2")).toBeNull();
    expect(appLines(store.getState(), "studio/w2").map((l) => [l.full, l.url])).toEqual([[":5173 on studio", undefined]]);
    ports([forward("on", 5174)]);
    expect(appUrl(store.getState(), "studio/w2")).toBe("http://localhost:5174");
    expect(appLines(store.getState(), "studio/w2").map((l) => l.url)).toEqual(["http://localhost:5174"]);
  });

  it("offers open on this Mac first, stop forward while a forward exists, and the direct address only as a copy for a server on all addresses", () => {
    ports([]);
    const loopback = endpointMenu("studio/w2", vite, store.getState());
    expect(labels(loopback)).toEqual(["open on this Mac", "focus logs", "—", "copy"]);
    expect(labels(entry(loopback, "copy").submenu!)).toEqual(["port"]);
    const everywhere = endpointMenu("studio/w2", next, store.getState());
    expect(labels(entry(everywhere, "copy").submenu!)).toEqual(["direct address", "port"]);
    expect(directUrl(store.getState(), next)).toBe("http://studio.tail.ts.net:3000");
    ports([forward("on", 5173)]);
    const forwarded = endpointMenu("studio/w2", vite, store.getState());
    expect(labels(forwarded)).toEqual(["open on this Mac", "stop forward", "focus logs", "—", "copy"]);
    expect(labels(entry(forwarded, "copy").submenu!)).toEqual(["url", "port"]);
  });

  it("forwards the port before it opens it, and stops the forward on request", () => {
    ports([]);
    vi.mocked(rpc).mockClear();
    entry(endpointMenu("studio/w2", vite, store.getState()), "open on this Mac").run!();
    expect(vi.mocked(rpc)).toHaveBeenCalledWith("port_forward", { worktree_id: "studio/w2", port: 5173 });
    ports([forward("on", 5173)]);
    entry(endpointMenu("studio/w2", vite, store.getState()), "stop forward").run!();
    expect(vi.mocked(rpc)).toHaveBeenCalledWith("port_unforward", { worktree_id: "studio/w2", port: 5173 });
  });

  it("says a remote port is on its machine and forwarded, and opens the forward with ↗", async () => {
    farChanged([vite]);
    ports([forward("on", 5174)]);
    render(<RuntimePopover worktree={there} />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Ports in far" }));
    await screen.findByText("Ports in far");
    const row = document.querySelector(".port-row")!;
    expect([...row.children].map((c) => c.textContent)).toEqual(["5173", "node on studio, forwarded", "Open "]);
    cleanup();
    ports([forward("starting", null)]);
    render(<PortsSection worktree={there} />);
    expect(document.querySelector(".port-row .port-state")).toHaveTextContent("connecting");
    cleanup();
    ports([]);
    render(<PortsSection worktree={there} />);
    vi.mocked(rpc).mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Forward" }));
    expect(vi.mocked(rpc)).toHaveBeenCalledWith("port_forward", { worktree_id: "studio/w2", port: 5173 });
  });

  it("lists a forward whose port has no endpoint in the Ports section, with a stop", () => {
    farChanged([]);
    ports([forward("waiting", 5173), { ...forward("on", 8080), remote_port: 8080, worktree_id: "studio/other" }]);
    vi.mocked(rpc).mockClear();
    render(<PortsSection worktree={there} />);
    const rows = [...document.querySelectorAll(".port-silent")];
    expect(rows.map((r) => r.textContent)).toEqual(["Nothing listens on :5173 yetStop forward"]);
    fireEvent.click(screen.getByRole("button", { name: "Stop forward" }));
    expect(vi.mocked(rpc)).toHaveBeenCalledWith("port_unforward", { worktree_id: "studio/w2", port: 5173 });
    cleanup();
    farChanged([vite]);
    render(<PortsSection worktree={there} />);
    expect(document.querySelectorAll(".port-row")).toHaveLength(1);
    expect(document.querySelectorAll(".port-silent")).toHaveLength(0);
  });

  it("says each state of a forward in words", () => {
    expect([forward("on", 5173), forward("starting", null), forward("waiting", 5173), { ...forward("failed", null), problem: "no route" }].map(forwardText)).toEqual([
      "on this Mac :5173",
      "forward starts",
      "forward waits for the line",
      "forward failed: no route",
    ]);
    expect(forwardText(null)).toBe("not on this Mac");
  });

  it("reads the host of an SSH target", () => {
    expect(["me@studio", "studio", "ssh://me@studio:2222", "me@[fd7a::1]:22"].map(targetHost)).toEqual(["studio", "studio", "studio", "[fd7a::1]"]);
  });
});
