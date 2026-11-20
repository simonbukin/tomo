import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const now = Date.now();
const used = (name: string, source: string, props: Record<string, string> = {}) => ({ at_ms: now - 1000, name, source, props });
const replies: Record<string, unknown> = {
  insights_events: [used("command.ran", "app", { command: "home" }), used("command.ran", "app", { command: "home" }), used("command.ran", "agent", { command: "home" }), used("palette.opened", "app")],
  insights_report: { since_ms: 0, first_ms: 0, counts: [], unused: ["command:keyboard_shortcuts", "menu.opened"] },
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

  it("shows the features used this week, the most used first, and the commands never run", async () => {
    render(<Settings />);
    section("Insights");
    await waitFor(() => expect(document.querySelectorAll(".usage-bar")).toHaveLength(2));
    const rows = [...document.querySelectorAll(".usage-bar")].map((r) => [...r.children].map((c) => c.textContent));
    expect(rows).toEqual([
      ["Home", "", "3", "1 by agents"],
      ["Palette", "", "1", ""],
    ]);
    expect(screen.getByText(/Never run this week: Keyboard shortcuts\./)).toBeTruthy();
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
