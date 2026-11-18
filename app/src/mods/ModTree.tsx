import type { CSSProperties, ReactNode } from "react";
import { openExternalUrl, openWorktree, runAction } from "../actions";
import { Button } from "../components/ui";
import type { ModFile } from "../types";
import { act } from "./runtime";
import { inputNow } from "./state";
import type { Click, ModNode, Tone } from "./tree";

const TONE_VAR: Record<Tone, string> = {
  muted: "var(--fg-2)",
  faint: "var(--fg-3)",
  accent: "var(--accent)",
  working: "var(--working)",
  waiting: "var(--waiting)",
  danger: "var(--danger)",
  success: "var(--success)",
};

const toned = (tone?: Tone): CSSProperties | undefined => (tone ? { color: TONE_VAR[tone] } : undefined);

function follow(mod: ModFile, click: Click, worktreeId: string | null, rerender: () => void): void {
  if ("run" in click) return runAction(click.run, "mod");
  if ("select" in click) return void openWorktree(click.select);
  if ("open" in click) return openExternalUrl(click.open);
  void act(mod.name, mod.source, click.action, inputNow(worktreeId)).then(rerender);
}

export function ModTree({ node, mod, worktreeId, rerender }: { node: ModNode; mod: ModFile; worktreeId: string | null; rerender: () => void }): ReactNode {
  const child = (n: ModNode, i: number) => <ModTree key={i} node={n} mod={mod} worktreeId={worktreeId} rerender={rerender} />;
  switch (node.type) {
    case "text":
      return (
        <span className={`mod-text mod-size-${node.size ?? "m"}${node.mono ? " mono" : ""}${node.bold ? " mod-bold" : ""}`} style={toned(node.tone)} title={node.hint}>
          {node.text}
        </span>
      );
    case "row":
    case "col":
      return (
        <div className={`mod-${node.type}${node.grow ? " mod-grow" : ""}`} style={{ gap: node.gap, alignItems: node.align === "start" ? "flex-start" : undefined }}>
          {node.children.map(child)}
        </div>
      );
    case "button": {
      const click = node.click;
      return (
        <Button
          variant="ghost"
          className={`mod-button${node.mono ? " mono" : ""}${node.children.length ? " mod-button-row" : ""}`}
          style={toned(node.tone)}
          title={node.hint}
          disabled={!click}
          data-insight={`mod ${mod.name}`}
          onClick={() => click && follow(mod, click, worktreeId, rerender)}
        >
          {node.label}
          {node.children.map(child)}
        </Button>
      );
    }
    case "mark":
      return <span className={`state state-${node.state} mod-mark`} aria-label={node.state} />;
    case "meter":
      return (
        <span className="mod-meter" style={node.width ? { width: node.width, flex: "none" } : undefined} role="meter" aria-valuenow={Math.round(node.value * 100)} aria-valuemin={0} aria-valuemax={100}>
          <span style={{ width: `${node.value * 100}%`, background: node.tone ? TONE_VAR[node.tone] : "var(--fg-2)" }} />
        </span>
      );
    case "spacer":
      return <span className="mod-spacer" />;
  }
}
