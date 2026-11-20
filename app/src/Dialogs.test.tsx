import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Repo, Worktree, WorktreePrefill } from "./types";

vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
vi.mock("./api", async (importOriginal) => {
  const { aWorktree } = await import("./test-fixtures");
  const replies: Record<string, unknown> = {
    branch_list: [
      { name: "feat/local", remote: null, upstream: null, committed_at_ms: 3000 },
      { name: "feat/remote-only", remote: "origin", upstream: null, committed_at_ms: 2000 },
      { name: "main", remote: null, upstream: "origin/main", committed_at_ms: 1000 },
    ],
    worktree_create: aWorktree({ id: "w9" }),
  };
  return (await import("./test-api")).mockApi(await importOriginal<typeof import("./api")>(), vi.fn((method: string) => Promise.resolve(replies[method] ?? null)));
});
vi.mock("./actions", async (importOriginal) => ({ ...(await importOriginal<typeof import("./actions")>()), openWorktree: vi.fn() }));
const nameField = vi.hoisted(() => ({ current: null as null | (() => null) }));
vi.mock("./addons", async (importOriginal) => ({ ...(await importOriginal<typeof import("./addons")>()), worktreeNameField: () => nameField.current }));

const { Dialogs } = await import("./Dialogs");
const { defaultRepoId } = await import("./createWorktree");
const { rpc } = await import("./api");
const { getState, setState } = await import("./store");

const repo = { id: "r1", name: "tomo", path: "/src/tomo", exists: true, worktree_parent: "/wt", branch_prefix: "you/" } as unknown as Repo;
const initial = getState();

const branchBox = () => screen.getByLabelText("Branch");
const optionNames = () => screen.queryAllByRole("option").map((o) => o.querySelector(".combobox-item-text")?.textContent);
const created = () => vi.mocked(rpc).mock.calls.find(([method]) => method === "worktree_create")?.[1] as Record<string, unknown> | undefined;

async function openDialog(prefill: WorktreePrefill = { repoId: "r1" }) {
  const user = userEvent.setup();
  render(<Dialogs />);
  setState({ dialog: { kind: "create-worktree", ...prefill } });
  await waitFor(() => expect(vi.mocked(rpc).mock.calls.some(([method]) => method === "branch_list")).toBe(true));
  return user;
}

beforeEach(() => {
  vi.mocked(rpc).mockClear();
  setState({ ...initial, loaded: true, repos: [repo] });
});
afterEach(cleanup);

describe("default repository", () => {
  const repos = [{ id: "tomo" }, { id: "acme" }] as Repo[];
  const wt = (id: string, repo_id: string, archived_at_ms: number | null = null) => ({ id, repo_id, archived_at_ms }) as unknown as Worktree;
  const worktrees = [wt("a", "acme"), wt("b", "acme"), wt("c", "tomo"), wt("d", "tomo", 1), wt("e", "tomo", 2)];

  it("uses the open worktree's repository", () => {
    expect(defaultRepoId(repos, worktrees, "c")).toBe("tomo");
  });

  it("otherwise uses the repository with the most live worktrees, not the first one added", () => {
    expect(defaultRepoId(repos, worktrees, null)).toBe("acme");
    expect(defaultRepoId(repos, [], null)).toBe("tomo");
    expect(defaultRepoId([], worktrees, null)).toBe("");
  });
});

describe("add a repository", () => {
  it("keeps Add off until the text can work, and says what is wrong under the field", async () => {
    const user = userEvent.setup();
    vi.mocked(rpc).mockImplementationOnce(() => Promise.reject(new Error("fatal: not a git repository (or any of the parent directories): .git")));
    render(<Dialogs />);
    setState({ dialog: { kind: "add-repo" } });
    const add = await screen.findByRole("button", { name: "Add" });
    expect(add).toBeDisabled();
    await user.type(screen.getByLabelText("Repository folder"), "notes");
    expect(add).toBeDisabled();
    await user.clear(screen.getByLabelText("Repository folder"));
    await user.type(screen.getByLabelText("Repository folder"), "~/code/notes-old");
    await user.click(add);
    expect(await screen.findByText("Not a git repository. Pick the folder that holds .git.")).toBeTruthy();
    await user.click(screen.getByRole("tab", { name: "Clone a URL" }));
    await user.type(screen.getByLabelText("Repository URL"), "git@github.com:acme/notes.git");
    expect(screen.getByText("Clones into /src/notes.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add" })).toBeEnabled();
  });
});

describe("new worktree dialog", () => {
  it("filters the branch list while the user types", async () => {
    const user = await openDialog();
    await user.type(branchBox(), "remote");
    await waitFor(() => expect(optionNames()).toEqual(["feat/remote-only"]));
  });

  it("creates from a pasted name that no branch matches", async () => {
    const user = await openDialog();
    await user.type(branchBox(), "feat/from-a-pull-request");
    await user.keyboard("{Enter}");
    await waitFor(() => expect(created()).toMatchObject({ branch: "feat/from-a-pull-request", new_branch: true, start_ref: null }));
  });

  it("says what Create does with the branch: new, local, or tracks a remote", async () => {
    const user = await openDialog();
    expect(screen.getByText("new")).toBeTruthy();
    expect(screen.getByText("from")).toBeTruthy();
    await user.type(branchBox(), "feat/loc");
    await user.click(await screen.findByText("feat/local"));
    expect(screen.getByText("local")).toBeTruthy();
    expect(screen.queryByText("from")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(created()).toMatchObject({ branch: "feat/local", new_branch: false, start_ref: null }));
  });

  it("picking a remote branch tracks it and starts from the remote", async () => {
    const user = await openDialog();
    await user.type(branchBox(), "feat/remote-only");
    await user.click(await screen.findByText("feat/remote-only"));
    expect(screen.getByText("tracks origin", { selector: ".field-chip" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(created()).toMatchObject({ branch: "feat/remote-only", new_branch: true, start_ref: "origin/feat/remote-only" }));
  });

  it("a new branch starts from the ref in the from box", async () => {
    const user = await openDialog();
    await user.type(branchBox(), "feat/new-thing");
    await user.type(screen.getByLabelText("Start from"), "release");
    await user.click(screen.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(created()).toMatchObject({ branch: "feat/new-thing", new_branch: true, start_ref: "release" }));
  });

  it("with a name field, an empty branch box shows the default name and still creates", async () => {
    nameField.current = () => null;
    const user = await openDialog();
    expect(branchBox()).toHaveAttribute("placeholder", "you/branch-name");
    await user.click(screen.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(created()).toMatchObject({ branch: "", new_branch: true }));
    expect(created()?.metadata).toBeUndefined();
    nameField.current = null;
  });

  it("without a name field, Create waits for a branch or a path", async () => {
    const user = await openDialog();
    expect(screen.getByRole("button", { name: "Create" })).toBeDisabled();
    await user.type(branchBox(), "feat/x");
    expect(screen.getByRole("button", { name: "Create", hidden: true })).toBeEnabled();
  });

  it("a plus on a tag group starts with that tag and sends it", async () => {
    const user = await openDialog({ tags: ["labor-relations"] });
    expect(screen.getByLabelText("Repository")).toHaveValue("r1");
    expect(screen.getByLabelText("Tags (comma-separated)")).toHaveValue("labor-relations");
    await user.type(branchBox(), "feat/loc");
    await user.click(await screen.findByText("feat/local"));
    await user.click(screen.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(created()).toMatchObject({ repo_id: "r1", metadata: { tags: ["labor-relations"] } }));
  });

  it("folds location and tags under one line, and sends clean tags", async () => {
    const user = await openDialog();
    expect(screen.queryByLabelText("Tags (comma-separated)")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Location and tags" }));
    await user.type(await screen.findByLabelText("Tags (comma-separated)"), "#a, b,, a");
    await user.type(branchBox(), "feat/loc");
    await user.click(await screen.findByText("feat/local"));
    await user.click(screen.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(created()?.metadata).toEqual({ tags: ["a", "b"] }));
  });
});
