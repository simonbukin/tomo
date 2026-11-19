import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const H = 3_600_000;
const now = Date.now();
const activity = [
  { id: "1", kind: "agent_started", occurred_at_ms: now - 31 * H, worktree_id: null, pane_id: "p1", agent_kind: "claude", title: "", detail: null, payload: null, attention_id: null },
  { id: "2", kind: "agent_started", occurred_at_ms: now - 6 * H, worktree_id: null, pane_id: "p2", agent_kind: "codex", title: "", detail: null, payload: null, attention_id: null },
  { id: "3", kind: "agent_exited", occurred_at_ms: now, worktree_id: null, pane_id: "p2", agent_kind: "codex", title: "", detail: null, payload: null, attention_id: null },
];
const replies: Record<string, unknown> = {
  activity_list: activity,
  config_check: [{ level: "error", key: "sleep_after_minutes", message: '"sixty" must be a number' }],
};
const rpc = vi.fn((method: string) => Promise.resolve(replies[method] ?? null));
vi.mock("./api", async (importOriginal) => (await import("./test-api")).mockApi(await importOriginal<typeof import("./api")>(), rpc));
const setConfig = vi.hoisted(() => vi.fn((_key: string, _value: unknown) => Promise.resolve(true)));
vi.mock("./commands/settings", async (importOriginal) => ({ ...(await importOriginal<typeof import("./commands/settings")>()), setConfig }));

const { Settings } = await import("./Settings");
const { getState, setState } = await import("./store");

const theme = (name: string, scheme = "dark") => ({ name, label: name, scheme, css: "", builtin: name !== "dusk" });
const config = {
  theme: { name: "system", light: "slab-light", dark: "slab-dark", colors: {}, look: null },
  notifications: { desktop: true, sounds: false, dock_badge: true },
  keybindings: { palette: "mod+k", new_space: "mod+n" },
  agents: {},
  editor_command: ["zed", "{path}"],
  font_family: "Geist Mono",
  font_size: 13,
  scrollback_lines: 10000,
  predictive_echo: "auto",
  shell: "/bin/zsh",
  sleep_after_minutes: 60,
  branch_prefix: "you/",
} as never;

beforeEach(() => {
  rpc.mockClear();
  setConfig.mockClear();
  setState({ config, themes: [theme("slab-dark"), theme("dusk"), theme("slab-light", "light")], dialog: null });
});
afterEach(cleanup);

const section = (name: string) => fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${name}`) }));
const configSets = () => setConfig.mock.calls.map(([key, value]) => ({ key, value }));

describe("settings", () => {
  it("names the section in the head, and the config file nav item carries the issue count", async () => {
    render(<Settings />);
    expect(screen.getByRole("heading", { name: "Appearance" })).toBeTruthy();
    await waitFor(() => expect(screen.getByLabelText("1 issue")).toBeTruthy());
    section("Notifications");
    expect(screen.getByRole("heading", { name: "Notifications" })).toBeTruthy();
  });

  it("opens at the section it was asked for once, and switches when asked again while open", async () => {
    setState({ settingsAt: "keyboard" });
    render(<Settings />);
    expect(screen.getByRole("heading", { name: "Keyboard" })).toBeTruthy();
    expect(getState().settingsAt).toBeUndefined();
    act(() => setState({ settingsAt: "notifications" }));
    expect(screen.getByRole("heading", { name: "Notifications" })).toBeTruthy();
    expect(getState().settingsAt).toBeUndefined();
    cleanup();
    render(<Settings />);
    expect(screen.getByRole("heading", { name: "Appearance" })).toBeTruthy();
  });

  it("picks a look apart from the theme", async () => {
    render(<Settings />);
    fireEvent.click(screen.getByRole("radio", { name: /Herdr/ }));
    await waitFor(() => expect(configSets()).toContainEqual({ key: "theme.look", value: "herdr" }));
  });

  it("moves the dark theme with the arrow keys and marks a theme of yours", async () => {
    render(<Settings />);
    const group = screen.getByRole("radiogroup", { name: "Dark theme" });
    expect(within(group).getByText("yours")).toBeTruthy();
    const current = group.querySelector<HTMLElement>('[data-theme-name="slab-dark"]')!;
    current.focus();
    fireEvent.keyDown(current, { key: "ArrowRight" });
    expect(document.activeElement?.getAttribute("data-theme-name")).toBe("dusk");
    await waitFor(() => expect(configSets()).toContainEqual({ key: "theme.dark", value: "dusk" }));
  });

  it("a switch saves at once", async () => {
    render(<Settings />);
    section("Notifications");
    fireEvent.click(screen.getByRole("switch", { name: "Dock badge" }));
    await waitFor(() => expect(configSets()).toContainEqual({ key: "notifications.dock_badge", value: false }));
  });

  it("a key that another command has asks before it swaps", async () => {
    render(<Settings />);
    section("Keyboard");
    const cap = screen.getByRole("button", { name: /^Shortcut for New space/ });
    fireEvent.click(cap);
    expect(cap.textContent).toBe("press keys…");
    fireEvent.keyDown(cap, { key: "k", code: "KeyK", metaKey: true });
    const dialog = getState().dialog;
    expect(dialog).toMatchObject({ kind: "confirm", confirmLabel: "Swap" });
    expect(configSets()).toEqual([]);
    if (dialog?.kind === "confirm") dialog.onConfirm(false);
    await waitFor(() => expect(configSets()).toEqual([{ key: "keybindings.new_space", value: "mod+k" }, { key: "keybindings.palette", value: "mod+n" }]));
  });

  it("shows agent time for the last seven days and the agents that did not run", async () => {
    render(<Settings />);
    section("Insights");
    await waitFor(() => expect(screen.getByText("Claude Code")).toBeTruthy());
    expect(screen.getByText("31h")).toBeTruthy();
    expect(screen.getByText("6h")).toBeTruthy();
    expect(screen.getByText("Not used this week: OpenCode, Pi.")).toBeTruthy();
  });

  it("lists config.toml read-only, marks a bad value, and turns a request into a prompt", async () => {
    render(<Settings />);
    section("Config file");
    await waitFor(() => expect(screen.getByText(/"sixty" must be a number/)).toBeTruthy());
    const copy = screen.getByRole("button", { name: "Copy prompt" });
    expect(copy).toBeDisabled();
    fireEvent.change(screen.getByLabelText("What to change"), { target: { value: "let idle agents sleep after 2 hours" } });
    expect(copy).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "1 issue" }));
    expect(getState().dialog).toEqual({ kind: "config-check" });
  });
});
