import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { codeSpans } from "./code-spans";
import { AnchoredMenu, Button, ConfirmDialog, DropdownMenu, DropdownMenuContent, DropdownMenuTrigger, MenuItems, Popover, PopoverContent, PopoverTrigger, RevealButton, Select, TooltipProvider, type MenuItem } from "./index";
import { tidySeparators } from "./menuItems";

afterEach(cleanup);

function items(run: (label: string) => void): MenuItem[] {
  return [
    { label: "open", run: () => run("open") },
    { label: "locked", disabled: true, run: () => run("locked") },
    { label: "flag", checked: true, run: () => run("flag") },
    { separator: true },
    { label: "more", submenu: [{ label: "child", run: () => run("child") }] },
  ];
}

describe("menu", () => {
  it("drops separators at the ends and in runs", () => {
    const sep: MenuItem = { separator: true };
    const a: MenuItem = { label: "a", run: () => {} };
    const b: MenuItem = { label: "b", run: () => {} };
    expect(tidySeparators([sep, a, sep, sep, b, sep])).toEqual([a, sep, b]);
    expect(tidySeparators([sep, sep])).toEqual([]);
    expect(tidySeparators([a, b])).toEqual([a, b]);
  });

  it("picks an item by its key while the menu is open, and shows the key and the hint", async () => {
    const user = userEvent.setup();
    const run = vi.fn();
    const keyed: MenuItem[] = [
      { label: "Claude Code", accel: "1", run: () => run("claude") },
      { label: "Terminal", accel: "t", run: () => run("terminal") },
      { separator: true },
      { label: "Archive…", hint: "keeps branch", danger: true, run: () => run("archive") },
    ];
    render(
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button />}>menu</DropdownMenuTrigger>
        <DropdownMenuContent>
          <MenuItems items={keyed} />
        </DropdownMenuContent>
      </DropdownMenu>,
    );
    await user.click(screen.getByRole("button", { name: "menu" }));
    const archive = await screen.findByRole("menuitem", { name: /Archive/ });
    expect(archive.querySelector(".menu-hint")?.textContent).toBe("keeps branch");
    expect(screen.getByRole("menuitem", { name: /Terminal/ }).querySelector(".menu-shortcut")?.textContent).toBe("T");
    await user.keyboard("t");
    expect(run).toHaveBeenCalledWith("terminal");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  });

  it("opens from a trigger, runs an item, and closes", async () => {
    const user = userEvent.setup();
    const run = vi.fn();
    render(
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button />}>menu</DropdownMenuTrigger>
        <DropdownMenuContent>
          <MenuItems items={items(run)} />
        </DropdownMenuContent>
      </DropdownMenu>,
    );
    await user.click(screen.getByRole("button", { name: "menu" }));
    await user.click(await screen.findByRole("menuitem", { name: "open" }));
    expect(run).toHaveBeenCalledWith("open");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  });

  it("a disabled item cannot activate", async () => {
    const user = userEvent.setup();
    const run = vi.fn();
    render(
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button />}>menu</DropdownMenuTrigger>
        <DropdownMenuContent>
          <MenuItems items={items(run)} />
        </DropdownMenuContent>
      </DropdownMenu>,
    );
    await user.click(screen.getByRole("button", { name: "menu" }));
    const locked = await screen.findByRole("menuitem", { name: "locked" });
    expect(locked).toHaveAttribute("aria-disabled", "true");
    await user.click(locked);
    expect(run).not.toHaveBeenCalled();
  });

  it("keyboard: arrows move, right arrow opens the submenu, Escape closes and returns focus", async () => {
    const user = userEvent.setup();
    const run = vi.fn();
    render(
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button />}>menu</DropdownMenuTrigger>
        <DropdownMenuContent>
          <MenuItems items={items(run)} />
        </DropdownMenuContent>
      </DropdownMenu>,
    );
    const trigger = screen.getByRole("button", { name: "menu" });
    trigger.focus();
    await user.keyboard("{Enter}");
    await screen.findByRole("menu");
    await user.keyboard("{ArrowDown}{ArrowDown}{ArrowDown}");
    await waitFor(() => expect(screen.getByRole("menuitem", { name: "more" })).toHaveAttribute("data-highlighted"));
    await user.keyboard("{ArrowRight}");
    const child = await screen.findByRole("menuitem", { name: "child" });
    await waitFor(() => expect(child).toHaveAttribute("data-highlighted"));
    await user.keyboard("{Enter}");
    expect(run).toHaveBeenCalledWith("child");
    expect(child).not.toBeInTheDocument();
    await user.click(trigger);
    await screen.findByRole("menu");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(trigger).toHaveFocus();
  });

  it("a checked item shows its checked state", async () => {
    const user = userEvent.setup();
    render(
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button />}>menu</DropdownMenuTrigger>
        <DropdownMenuContent>
          <MenuItems items={items(() => {})} />
        </DropdownMenuContent>
      </DropdownMenu>,
    );
    await user.click(screen.getByRole("button", { name: "menu" }));
    expect(await screen.findByRole("menuitemcheckbox", { name: "flag" })).toHaveAttribute("aria-checked", "true");
  });

  it("an anchored menu opens at a point without a trigger and reports close", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    render(<AnchoredMenu open anchor={{ x: 40, y: 40 }} items={items(() => {})} onOpenChange={onOpenChange} />);
    expect(await screen.findByRole("menu")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(onOpenChange).toHaveBeenCalledWith(false, expect.anything());
  });
});

describe("dialog", () => {
  it("confirm focuses the confirm button, Escape cancels, and focus returns to the opener", async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    function Host() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <Button onClick={() => setOpen(true)}>archive</Button>
          <ConfirmDialog open={open} onOpenChange={setOpen} title="Archive?" description="Sure?" confirmLabel="Archive" onConfirm={onConfirm} />
        </>
      );
    }
    render(<Host />);
    const opener = screen.getByRole("button", { name: "archive" });
    await user.click(opener);
    const ok = await screen.findByRole("button", { name: "Archive" });
    await waitFor(() => expect(ok).toHaveFocus());
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(onConfirm).not.toHaveBeenCalled();
    await waitFor(() => expect(opener).toHaveFocus());
    await user.click(opener);
    await user.click(await screen.findByRole("button", { name: "Archive" }));
    expect(onConfirm).toHaveBeenCalledWith(false);
  });
});

describe("a destructive confirm", () => {
  it("starts on Cancel, so Return does not press the red button, and shows a branch in mono", async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    function Host() {
      const [open, setOpen] = useState(true);
      return <ConfirmDialog open={open} onOpenChange={setOpen} title="Archive Nanae?" description="The worktree folder is removed. The branch `fix/pane-resume-offset` stays." confirmLabel="Archive" destructive onConfirm={onConfirm} />;
    }
    render(<Host />);
    const cancel = await screen.findByRole("button", { name: "Cancel" });
    await waitFor(() => expect(cancel).toHaveFocus());
    expect(screen.getByText("fix/pane-resume-offset").tagName).toBe("CODE");
    await user.keyboard("{Enter}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("splits backticks into code spans and leaves an unpaired one as text", () => {
    expect(codeSpans("The branch `a/b` stays.")).toEqual([
      { text: "The branch ", code: false },
      { text: "a/b", code: true },
      { text: " stays.", code: false },
    ]);
    expect(codeSpans("one ` tick")).toEqual([{ text: "one ` tick", code: false }]);
  });
});

describe("popover", () => {
  it("dismisses on outside click", async () => {
    const user = userEvent.setup();
    render(
      <div>
        <Popover>
          <PopoverTrigger render={<Button />}>info</PopoverTrigger>
          <PopoverContent>hello</PopoverContent>
        </Popover>
        <Button>elsewhere</Button>
      </div>,
    );
    await user.click(screen.getByRole("button", { name: "info" }));
    expect(await screen.findByText("hello")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "elsewhere" }));
    await waitFor(() => expect(screen.queryByText("hello")).toBeNull());
  });
});

describe("select", () => {
  it("changes the value from the keyboard", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    function Host() {
      const [v, setV] = useState<string | null>("a");
      return <Select aria-label="Pick" value={v} onValueChange={(x) => { setV(x); onChange(x); }} options={[{ value: "a", label: "alpha" }, { value: "b", label: "beta" }]} />;
    }
    render(<Host />);
    const trigger = screen.getByRole("combobox", { name: "Pick" });
    await act(async () => trigger.focus());
    await user.keyboard("{ArrowDown}");
    await screen.findByRole("listbox");
    await user.keyboard("{ArrowDown}{Enter}");
    await waitFor(() => expect(onChange).toHaveBeenCalledWith("b"));
  });
});

describe("tooltip", () => {
  it("icon buttons expose their label", () => {
    render(
      <TooltipProvider>
        <Button aria-label="Close" />
      </TooltipProvider>,
    );
    expect(screen.getByRole("button", { name: "Close" })).toBeInTheDocument();
  });
});

describe("reveal button", () => {
  it("keeps the full name for assistive tech and hides the short label from it", async () => {
    const onClick = vi.fn();
    render(<RevealButton label="new worktree" name="New worktree in tomo" onClick={onClick}>+</RevealButton>);
    const button = screen.getByRole("button", { name: "New worktree in tomo" });
    expect(button.querySelector(".btn-reveal-label")).toHaveAttribute("aria-hidden");
    await userEvent.click(button);
    expect(onClick).toHaveBeenCalledOnce();
  });
});
