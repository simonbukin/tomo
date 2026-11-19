import { Copy } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "./button";
import { cx } from "./cx";

export interface CopyPromptProps {
  /** The exact text an agent gets. It shows in full, in mono. */
  prompt: string;
  /** Called after the prompt is on the clipboard, or with the error when the copy failed. */
  onCopied?: (error?: unknown) => void;
  className?: string;
}

const COPIED_MS = 1600;

/** The one agent handoff: the exact prompt and one Copy prompt button. It never picks the agent or opens a tab. */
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
    <div className={cx("copy-prompt", className)}>
      <div className="copy-prompt-head">
        <Copy className="icon" aria-hidden />
        Or hand it to an agent
      </div>
      <p className="copy-prompt-text mono">{`"${prompt}"`}</p>
      <div className="copy-prompt-actions">
        <Button variant="default" size="sm" onClick={copy}>
          {copied ? "Copied" : "Copy prompt"}
        </Button>
      </div>
    </div>
  );
}
