import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const report = {
  since_ms: 0,
  first_ms: 0,
  counts: [
    { name: "command.ran", count: 12, last_ms: 0, by_source: { app: 12 } },
    { name: "call.pane_swap", count: 3, last_ms: 0, by_source: { app: 2, agent: 1 } },
  ],
  unused: ["command:zoom_pane", "menu.opened"],
};
const rpc = vi.fn((method: string) => Promise.resolve(method === "insights_report" ? report : null));
vi.mock("./api", async (importOriginal) => (await import("./test-api")).mockApi(await importOriginal<typeof import("./api")>(), rpc));

const { Settings } = await import("./Settings");
const { setState } = await import("./store");

afterEach(cleanup);

describe("the insights section", () => {
  it("lists the most used features with their counts, then what was not used", async () => {
    setState({ config: null });
    render(<Settings />);
    fireEvent.click(screen.getByRole("button", { name: "insights" }));
    await waitFor(() => expect(screen.getByText("command.ran")).toBeTruthy());
    expect(rpc).toHaveBeenCalledWith("insights_report", expect.objectContaining({ since_ms: expect.any(Number) }));
    expect(screen.getByText("12")).toBeTruthy();
    expect(screen.getByText("app agent")).toBeTruthy();
    expect(screen.getByText(/zoom_pane/).textContent).toContain("menu.opened");
  });
});

describe("the theme picker", () => {
  it("moves the selection and the focus with the arrow keys", async () => {
    const theme = (name: string) => ({ name, label: name, scheme: "dark", css: "", builtin: true });
    setState({
      config: { theme: { name: "slab-dark", light: "slab-light", dark: "slab-dark", colors: {} }, terminal: {}, keybindings: {} } as never,
      themes: [theme("slab-dark"), theme("graphite"), theme("moss")],
    });
    render(<Settings />);
    fireEvent.click(screen.getByRole("button", { name: "appearance" }));
    const group = screen.getByRole("radiogroup", { name: "Theme" });
    const current = group.querySelector<HTMLElement>('[data-theme-name="slab-dark"]')!;
    expect(current.tabIndex).toBe(0);
    current.focus();
    fireEvent.keyDown(current, { key: "ArrowRight" });
    expect(document.activeElement?.getAttribute("data-theme-name")).toBe("graphite");
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("config_set", expect.objectContaining({ key: "theme.name", value: "graphite" })));
  });
});
