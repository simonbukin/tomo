/** What failed, then why, in plain words: "Archive failed: uncommitted changes". */
export function rowErrorText(op: string, message: string): string {
  const what = op ? `${op.charAt(0).toUpperCase()}${op.slice(1)} failed` : "Failed";
  const why = message.trim().replace(/\.$/, "");
  return why ? `${what}: ${why}` : what;
}
