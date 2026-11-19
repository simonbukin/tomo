import { useRef, useState } from "react";
import { Button } from "./button";
import { codeSpans } from "./code-spans";
import { Dialog, DialogActions, DialogContent, DialogDescription, DialogTitle } from "./dialog";

export interface ConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The action and the name, as a question: `Archive Nanae?` */
  title: string;
  /** What goes and what stays. Text in backticks shows in mono, for a branch or a path. */
  description?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  /** Optional checkbox shown under the description. Its value is passed to `onConfirm`. */
  check?: string;
  onConfirm: (checked: boolean) => void;
}

/**
 * The one confirmation pattern. Cancel and the action sit on the right, the action last. Focus starts on the
 * action, except a destructive one: then it starts on Cancel, so Return never presses a red button. Escape cancels.
 */
export function ConfirmDialog({ open, onOpenChange, title, description, confirmLabel = "OK", cancelLabel = "Cancel", destructive = false, check, onConfirm }: ConfirmDialogProps) {
  const [checked, setChecked] = useState(false);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const confirm = () => {
    onOpenChange(false);
    onConfirm(checked);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange} onOpenChangeComplete={(o) => !o && setChecked(false)}>
      <DialogContent width={420} className="confirm" initialFocus={destructive ? cancelRef : confirmRef}>
        <DialogTitle>{title}</DialogTitle>
        {description && (
          <DialogDescription>
            {codeSpans(description).map((p, i) => (p.code ? <code key={i}>{p.text}</code> : p.text))}
          </DialogDescription>
        )}
        {check && (
          <label className="check">
            <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} /> {check}
          </label>
        )}
        <DialogActions>
          <Button ref={cancelRef} variant="ghost" onClick={() => onOpenChange(false)}>
            {cancelLabel}
          </Button>
          <Button ref={confirmRef} variant={destructive ? "danger" : "default"} onClick={confirm}>
            {confirmLabel}
          </Button>
        </DialogActions>
      </DialogContent>
    </Dialog>
  );
}
