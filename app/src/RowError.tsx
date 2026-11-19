import type { KeyboardEvent, MouseEvent } from "react";
import { Button } from "./components/ui";
import { rowErrorText } from "./rowErrorModel";
import { setRowError, useStore } from "./store";
import type { Id } from "./types";

export interface RowErrorLineProps {
  readonly worktreeId: Id;
  readonly op: string;
  readonly message: string;
  readonly retry?: () => void;
}

/**
 * The reason an action of one space failed, under the space's name where the branch line was, with Retry. Retry or
 * Escape clears it. The row puts its red tint behind it.
 */
export function RowErrorLine({ worktreeId, op, message, retry }: RowErrorLineProps) {
  const clear = () => setRowError(worktreeId, null);
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    e.stopPropagation();
    clear();
  };
  const onRetry = (e: MouseEvent) => {
    e.stopPropagation();
    clear();
    retry?.();
  };
  return (
    <div className="row-error" role="alert" onKeyDown={onKeyDown}>
      <span className="row-error-text" title={message}>
        {rowErrorText(op, message)}
      </span>
      {retry && (
        <Button size="sm" variant="subtle" className="row-error-retry" onClick={onRetry}>
          Retry
        </Button>
      )}
    </div>
  );
}

/** The row error of a space from the store, or nothing. */
export function RowError({ worktreeId }: { worktreeId: Id }) {
  const error = useStore((s) => s.rowErrors[worktreeId] ?? null);
  return error ? <RowErrorLine worktreeId={worktreeId} op={error.op} message={error.message} retry={error.retry} /> : null;
}
