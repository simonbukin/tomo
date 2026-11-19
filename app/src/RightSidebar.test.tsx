import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MenuItem } from "./components/ui";
import type { AgentPresence, FsEntry, Worktree } from "./types";

vi.mock("./api", async (importOriginal) => (await import("./test-api")).mockApi(await importOriginal<typeof import("./api")>(), vi.fn(() => Promise.resolve(null))));

const { rpc } = await import("./api");
const { RightSidebar } = await import("./RightSidebar");
const { ago } = await import("./previewModel");
const { getState, setState } = await import("./store");
const { defaultUi } = await import("./uiState");

const wt = { id: "w1", name: "kobe", repo_id: "r1", path: "/src/kobe", branch: "feat/kobe", head: "abc1234", detached: false, exists: true, archived_at_ms: null, git: null, metadata: { state: null, tags: [], project: null, display_name: null } } as unknown as Worktree;

const initial = getState();
beforeEach(() => setState({ ...initial, loaded: true, worktrees: [wt], ui: { ...defaultUi, view: "worktree", activeWorktreeId: "w1" } }));
afterEach(cleanup);

const now = Date.now();
const entries: FsEntry[] = [
  { name: "README.md", rel_path: "README.md", is_dir: false, size: 120, modified_ms: now - 2 * 86_400_000 },
  { name: "src", rel_path: "src", is_dir: true, size: 0, modified_ms: now - 3 * 3_600_000 },
  { name: "report.html", rel_path: "report.html", is_dir: false, size: 4096, modified_ms: now - 30_000 },
];
const recent: FsEntry[] = [
  { name: "report.html", rel_path: "report.html", is_dir: false, size: 4096, modified_ms: now - 30_000 },
  { name: "main.ts", rel_path: "src/main.ts", is_dir: false, size: 900, modified_ms: now - 3 * 3_600_000 },
];
const labels = (items: MenuItem[]) => items.map((it) => ("separator" in it ? "—" : it.label));
const mocked = rpc as unknown as ReturnType<typeof vi.fn>;

describe("open inspector headings", () => {
  it("shows the section icon, then the lowercase label, and the chevron last", () => {
    const { container } = render(<RightSidebar worktree={wt} />);
    const sections = [...container.querySelectorAll(".side-section")];
    expect(sections.map((s) => s.getAttribute("data-section"))).toEqual(expect.arrayContaining(["worktree", "git", "processes", "sessions", "files"]));
    for (const section of sections) {
      expect(section.querySelector(".section-fold")?.children[0]?.tagName).toBe("svg");
      expect(section.querySelector(".section-label")?.lastElementChild?.classList.contains("chevron")).toBe(true);
    }
    expect(container.querySelector('[data-section="git"] .section-fold')?.textContent).toMatch(/^git/);
    expect(container.querySelector('[data-section="processes"] .section-fold')?.textContent).toMatch(/^processes/);
  });
});

describe("files by recency", () => {
  afterEach(() => mocked.mockImplementation(() => Promise.resolve(null)));

  it("writes a short age per entry", () => {
    expect(ago(now - 30_000)).toBe("now");
    expect(ago(now - 12 * 60_000)).toBe("12m");
    expect(ago(now - 3 * 3_600_000)).toBe("3h");
    expect(ago(now - 2 * 86_400_000)).toBe("2d");
  });

  it("shows the daemon's recent files flat and gives a row open, reveal, and copy", async () => {
    mocked.mockImplementation((method: string) => Promise.resolve(method === "fs_recent" ? recent : null));
    const { container } = render(<RightSidebar worktree={wt} />);
    await screen.findByText("report.html");
    expect([...container.querySelectorAll(".file-tree .file-name")].map((n) => n.textContent)).toEqual(["report.html", "main.ts"]);
    expect(container.querySelector(".file-row .file-age")?.textContent).toBe("now");
    fireEvent.contextMenu(screen.getByText("report.html"));
    expect(labels(getState().menu!.items)).toEqual(expect.arrayContaining(["Open in editor", "Reveal in Finder", "Copy path"]));
  });

  it("shows the tree in the daemon order when the link says tree", async () => {
    mocked.mockImplementation((method: string) => Promise.resolve(method === "fs_recent" ? recent : method === "fs_list" ? entries : null));
    const { container } = render(<RightSidebar worktree={wt} />);
    fireEvent.click(screen.getByRole("button", { name: "recent" }));
    await screen.findByText("README.md");
    expect([...container.querySelectorAll(".file-tree .file-name")].map((n) => n.textContent)).toEqual(["README.md", "src", "report.html"]);
  });
});

describe("agent sessions", () => {
  afterEach(() => mocked.mockImplementation(() => Promise.resolve(null)));

  const session = (id: string, title: string) => ({ kind: "claude", id, title, branch: null, updated_at_ms: now - 12 * 60_000, turns: 3, path: `/s/${id}.jsonl` });
  const agent = { pane_id: "p1", worktree_id: "w1", kind: "claude", state: "working", session_ref: "live", authority: "hook", updated_at_ms: now, pid: 1 } as unknown as AgentPresence;
  const sessionsFrom = (list: unknown[]) => mocked.mockImplementation((method: string) => Promise.resolve(method === "session_list" ? list : null));
  const section = (container: HTMLElement) => container.querySelector('[data-section="sessions"]')!;

  it("shows the session that runs now as a running row that goes to its pane", async () => {
    sessionsFrom([session("live", "fix the build")]);
    setState({ ...getState(), agents: { p1: agent } });
    const { container } = render(<RightSidebar worktree={wt} />);
    await screen.findByText("fix the build");
    expect(section(container).querySelector(".right")?.textContent).toBe("1");
    expect(screen.getByText("running")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "go to" }));
    expect(mocked).toHaveBeenCalledWith("pane_focus", { pane_id: "p1" });
  });

  it("counts the running row and the resumable row", async () => {
    sessionsFrom([session("live", "fix the build"), session("old", "write the docs")]);
    setState({ ...getState(), agents: { p1: agent } });
    const { container } = render(<RightSidebar worktree={wt} />);
    await screen.findByText("write the docs");
    expect([...section(container).querySelectorAll(".session-title")].map((n) => n.textContent)).toEqual(["fix the build", "write the docs"]);
    expect(section(container).querySelector(".right")?.textContent).toBe("2");
    expect(screen.getAllByRole("button", { name: "resume" })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "go to" })).toHaveLength(1);
  });

  it("says there are no sessions and shows no count", async () => {
    sessionsFrom([]);
    const { container } = render(<RightSidebar worktree={wt} />);
    await screen.findByText("no agent sessions rooted here");
    expect(section(container).querySelector(".right")).toBeNull();
    expect(section(container).querySelector(".session-row")).toBeNull();
  });
});
