import { describe, expect, it } from "vitest";
import { askLine, attentionDelivery, attentionToastKey, configPath, configProblemPrompt, configProblemToast, looksAt, notificationText, route, type AttentionNames, type RouteContext } from "./notifyRoute";
import type { AttentionItem } from "./types";

const onPane: RouteContext = { windowFocused: true, desktopEnabled: true, view: "worktree", activeWorktreeId: "w1", focusedPaneId: "p1" };
const elsewhere: RouteContext = { ...onPane, activeWorktreeId: "w2", focusedPaneId: "p9" };
const away: RouteContext = { ...onPane, windowFocused: false };
const target = { worktree_id: "w1", pane_id: "p1" };

const item = (kind: AttentionItem["kind"], message = "App exited with code 1"): AttentionItem => ({
  id: "a1",
  worktree_id: "w1",
  pane_id: "p1",
  level: "attention",
  message,
  created_at_ms: 0,
  viewed_at_ms: null,
  kind,
  url: null,
  agent_kind: null,
  resolved_at_ms: null,
});
const names: AttentionNames = { worktree: "aogashima", source: { kind: "action", id: "storybook", label: "Storybook", restartable: true } };

describe("looksAt", () => {
  it("is true only while Tomo is focused on the pane, or on the worktree for an item without a pane", () => {
    expect(looksAt(target, onPane)).toBe(true);
    expect(looksAt({ ...target, pane_id: null }, onPane)).toBe(true);
    expect(looksAt(target, away)).toBe(false);
    expect(looksAt(target, { ...onPane, focusedPaneId: "p2" })).toBe(false);
    expect(looksAt(target, { ...onPane, view: "home" })).toBe(false);
    expect(looksAt({ ...target, worktree_id: "w2" }, onPane)).toBe(false);
  });
});

describe("route: the PRD table", () => {
  it("copied branch and theme changed go to the status message only", () => {
    expect(route("success", onPane)).toEqual(["status"]);
    expect(route("success", away)).toEqual(["status"]);
  });

  it("a crash shows on its pane bar, toasts unless the user already looks at it, and notifies the desktop while away", () => {
    expect(route("crash", elsewhere, target)).toEqual(["pane", "toast"]);
    expect(route("crash", onPane, target)).toEqual(["pane"]);
    expect(route("crash", away, target)).toEqual(["pane", "toast", "desktop"]);
    expect(route("crash", { ...away, desktopEnabled: false }, target)).toEqual(["pane", "toast"]);
  });

  it("a waiting agent never toasts while Tomo is focused and notifies the desktop while away", () => {
    expect(route("waiting", elsewhere, target)).toEqual([]);
    expect(route("waiting", onPane, target)).toEqual([]);
    expect(route("waiting", away, target)).toEqual(["desktop"]);
  });

  it("a human checkpoint always chimes and shows on its pane bar, toasts when not on its pane, and notifies the desktop while away", () => {
    expect(route("checkpoint", elsewhere, target)).toEqual(["chime", "pane", "toast"]);
    expect(route("checkpoint", onPane, target)).toEqual(["chime", "pane"]);
    expect(route("checkpoint", away, target)).toEqual(["chime", "pane", "toast", "desktop"]);
  });

  it("config warnings and failures toast; a daemon reconnect toasts only when it is prolonged", () => {
    expect(route("config_warning", onPane)).toEqual(["toast"]);
    expect(route("failure", onPane)).toEqual(["toast"]);
    expect(route("daemon_reconnected", onPane)).toEqual([]);
    expect(route("daemon_disconnected", onPane)).toEqual(["status"]);
  });

  it("a failed action of one space goes to its row, never a toast", () => {
    expect(route("space_failure", elsewhere)).toEqual(["row"]);
    expect(route("space_failure", away)).toEqual(["row"]);
  });
});

describe("attentionDelivery: scenarios", () => {
  it("D: a crash elsewhere gives an error toast with Logs and Restart, keyed to the attention item", () => {
    const d = attentionDelivery(item("crash"), elsewhere, names);
    expect(d.toast).toEqual({ key: attentionToastKey("a1"), level: "error", title: "Storybook crashed", detail: "exit code 1 in aogashima", actions: ["logs", "restart"] });
    expect(d.desktop).toBeNull();
    expect(d.markSeen).toBe(false);
  });

  it("D: a crash without a known Action or pane offers no dead actions", () => {
    const d = attentionDelivery({ ...item("crash", "gone"), pane_id: null }, elsewhere, { worktree: null, source: null });
    expect(d.toast).toMatchObject({ title: "Action crashed", detail: "gone", actions: [] });
  });

  it("E: a crash while the user looks at its logs gives no toast", () => {
    expect(attentionDelivery(item("crash"), onPane, names)).toEqual({ channels: ["pane"], markSeen: false, toast: null, desktop: null });
  });

  it("F: a checkpoint while Tomo is unfocused gives a desktop notification, a toast, and a chime", () => {
    const d = attentionDelivery({ ...item("checkpoint", "check the login page"), agent_kind: "claude" }, away, names);
    expect(d.channels).toEqual(["chime", "pane", "toast", "desktop"]);
    expect(d.desktop).toEqual({ title: "aogashima", body: "claude asks for a review\ncheck the login page" });
    expect(d.toast).toMatchObject({ level: "warning", title: "claude asks for a review in aogashima", detail: "check the login page", actions: ["open", "resolve"] });
  });

  it("a waiting item on the focused pane is marked seen and gets no toast", () => {
    expect(attentionDelivery(item("waiting", "Claude is waiting"), onPane, names)).toEqual({ channels: [], markSeen: true, toast: null, desktop: null });
    expect(attentionDelivery(item("waiting", "Claude is waiting"), elsewhere, names).toast).toBeNull();
  });
});

describe("notificationText", () => {
  it("titles the space and says what happened, the agent first", () => {
    expect(notificationText({ kind: "checkpoint", message: "check the login page", agent_kind: "claude" }, "aogashima")).toEqual({ title: "aogashima", body: "claude asks for a review\ncheck the login page" });
    expect(notificationText({ kind: "waiting", message: "Which port?", agent_kind: "codex" }, null)).toEqual({ title: "Tomo", body: "codex has a question\nWhich port?" });
    expect(notificationText({ kind: "crash", message: "App exited with code 1", agent_kind: null }, "aogashima")).toEqual({ title: "aogashima", body: "App exited with code 1" });
  });

  it("never uses a dot separator", () => {
    const d = attentionDelivery(item("crash"), away, names);
    expect(JSON.stringify(d)).not.toContain(" · ");
    expect(askLine({ kind: "checkpoint", agent_kind: null })).toBe("the agent asks for a review");
  });
});

describe("config problem", () => {
  const issue = { key: "sleep_after_minutes", message: "must be a number, not \"sixty\"; Tomo uses 60" };

  it("offers Open config, and Copy prompt as the fix on the right", () => {
    const copied: string[] = [];
    const t = configProblemToast([issue, { key: "theme", message: "unknown theme" }], "/Users/you/.tomo/config.toml", { open: () => {}, copy: (p) => copied.push(p) })!;
    expect(t).toMatchObject({ key: "config", level: "warning", title: "Config problem", detail: `sleep_after_minutes: ${issue.message} (1 more)` });
    expect(t.actions!.map((a) => a.label)).toEqual(["Open config", "Copy prompt"]);
    t.actions![1].run();
    expect(copied[0]).toContain("sleep_after_minutes");
    expect(configProblemToast([], "x", { open: () => {}, copy: () => {} })).toBeNull();
  });

  it("names the setting, the bad value, the file, and the docs in the prompt", () => {
    const prompt = configProblemPrompt(issue, configPath("/Users/you/.tomo/"));
    expect(prompt).toContain("/Users/you/.tomo/config.toml");
    expect(prompt).toContain("`sleep_after_minutes`");
    expect(prompt).toContain("\"sixty\"");
    expect(prompt).toContain("docs/data-model.md");
    expect(configPath(null)).toBe("config.toml");
  });
});
