import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("./api", async (original) => ({ ...(await original<typeof import("./api")>()), rpc: vi.fn(async () => null) }));

import { applyFrame } from "./daemonSync";
import { SpaceAvatar } from "./SpaceAvatar";
import { getState, setState } from "./store";
import type { Frame } from "./types";

const naming = (worktree_id: string, on: boolean) => ({ event: "worktree_naming", data: { worktree_id, naming: on } }) as unknown as Frame;
const initial = getState();
afterEach(() => {
  cleanup();
  setState(initial);
});

describe("a space that the daemon is naming", () => {
  it("turns a ring on its avatar until the daemon says the naming ended", () => {
    const { container } = render(<SpaceAvatar w={{ id: "w1", name: "home" }} />);
    const avatar = () => container.querySelector(".space-avatar");
    expect(avatar()?.hasAttribute("data-naming")).toBe(false);
    act(() => applyFrame(naming("w1", true)));
    expect(avatar()?.hasAttribute("data-naming")).toBe(true);
    act(() => applyFrame(naming("w2", true)));
    act(() => applyFrame(naming("w1", false)));
    expect(avatar()?.hasAttribute("data-naming")).toBe(false);
    expect(getState().naming).toEqual({ w2: true });
  });
});
