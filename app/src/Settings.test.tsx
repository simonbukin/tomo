import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const report = {
  since_ms: 0,
  first_ms: 0,
  counts: [
    { kind: "command", name: "new_tab", detail: null, count: 12, last_ms: 0 },
    { kind: "click", name: "Open in Zed", detail: "right-sidebar", count: 3, last_ms: 0 },
  ],
  unused: ["command:zoom_pane", "ui:lens"],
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
    await waitFor(() => expect(screen.getByText("new_tab")).toBeTruthy());
    expect(rpc).toHaveBeenCalledWith("insights_report", expect.objectContaining({ since_ms: expect.any(Number) }));
    expect(screen.getByText("12")).toBeTruthy();
    expect(screen.getByText(/right-sidebar/)).toBeTruthy();
    expect(screen.getByText(/zoom_pane/).textContent).toContain("lens");
  });
});
