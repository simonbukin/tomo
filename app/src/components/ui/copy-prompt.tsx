import { Check, Copy } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "./button";
import { cx } from "./cx";
import { Tooltip } from "./tooltip";

export interface CopyPromptProps {
  /** The exact text an agent gets. The button's tooltip shows it in full. */
  prompt: string;
  /** Called after the prompt is on the clipboard, or with the error when the copy failed. */
  onCopied?: (error?: unknown) => void;
  className?: string;
}

const COPIED_MS = 1600;

/** The one agent handoff: one Copy prompt button. It never picks the agent or opens a tab. */
export function CopyPrompt({ prompt, onCopied, className }: CopyPromptProps) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), COPIED_MS);
    return () => window.clearTimeout(timer);
  }, [copied]);
  const copy = () =>
    navigator.clipboard.writeText(prompt).then(
      () => {
        setCopied(true);
        onCopied?.();
      },
      (e: unknown) => onCopied?.(e),
    );
  return (
    <Tooltip content={<span className="copy-prompt-tip mono">{prompt}</span>}>
      <Button variant="subtle" size="sm" className={cx("copy-prompt", className)} onClick={copy}>
        {copied ? <Check className="icon" aria-hidden /> : <Copy className="icon" aria-hidden />}
        {copied ? "Copied" : "Copy prompt"}
      </Button>
    </Tooltip>
  );
}
