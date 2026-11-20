import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FOCUS_SETTLE_MS, useSettlingBlur } from "./settleFocus";

function Field({ leave }: { leave: () => void }) {
  return <input aria-label="name" onBlur={useSettlingBlur(leave)} />;
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("settling blur", () => {
  it("keeps a new field through the focus change a double-click causes, then leaves on a later blur", () => {
    vi.useFakeTimers();
    const leave = vi.fn();
    render(<Field leave={leave} />);
    fireEvent.blur(screen.getByLabelText("name"));
    expect(leave).not.toHaveBeenCalled();
    vi.advanceTimersByTime(FOCUS_SETTLE_MS + 1);
    fireEvent.blur(screen.getByLabelText("name"));
    expect(leave).toHaveBeenCalledOnce();
  });
});
