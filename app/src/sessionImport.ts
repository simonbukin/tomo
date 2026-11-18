import type { AgentKind, ScannedSession } from "./types";

export type FolderGroup = {
  folder: string;
  exists: boolean;
  spaceId: string | null;
  sessions: ScannedSession[];
};

const AGENT_NAMES: Record<AgentKind, string> = { claude: "Claude", codex: "Codex", pi: "Pi", opencode: "OpenCode" };

export const agentName = (kind: AgentKind): string => AGENT_NAMES[kind];

export const sessionKey = (s: ScannedSession): string => `${s.kind}:${s.session_id}`;

const haystack = (s: ScannedSession): string => [s.folder, s.title ?? "", AGENT_NAMES[s.kind], s.session_id, s.branch ?? ""].join("\n").toLowerCase();

/** The sessions that hold every word of `query` in the folder, the title, the agent, the id or the branch. */
export function filterSessions(list: readonly ScannedSession[], query: string): ScannedSession[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return list.filter((s) => {
    const text = haystack(s);
    return words.every((w) => text.includes(w));
  });
}

/** One group for each folder, in the order of their newest sessions. Each group has its newest session first. */
export function groupByFolder(list: readonly ScannedSession[]): FolderGroup[] {
  const newest = [...list].sort((a, b) => b.updated_at_ms - a.updated_at_ms);
  const folders = [...new Set(newest.map((s) => s.folder))];
  return folders.map((folder) => {
    const sessions = newest.filter((s) => s.folder === folder);
    return { folder, exists: sessions[0].folder_exists, spaceId: sessions[0].worktree_id, sessions };
  });
}

/** The sessions that can be imported, in the order of the screen, so the arrow keys follow what the eye sees. */
export const importableRows = (groups: readonly FolderGroup[]): ScannedSession[] => groups.filter((g) => g.exists).flatMap((g) => g.sessions);

/** The selection after an arrow key: it stays in the list, and a selection that the filter removed goes to the top. */
export function moveSelection(rows: readonly ScannedSession[], selected: string | null, step: number): string | null {
  if (rows.length === 0) return null;
  const at = rows.findIndex((s) => sessionKey(s) === selected);
  const next = at < 0 ? 0 : Math.min(rows.length - 1, Math.max(0, at + step));
  return sessionKey(rows[next]);
}

/** The session that Enter imports: the selected one, else the first. */
export function chosenSession(rows: readonly ScannedSession[], selected: string | null): ScannedSession | null {
  return rows.find((s) => sessionKey(s) === selected) ?? rows[0] ?? null;
}

/** The last folder of the path, and the folders above it. */
export function splitFolder(folder: string): { name: string; parent: string } {
  const trimmed = folder.replace(/(.)\/+$/, "$1");
  const cut = trimmed.lastIndexOf("/");
  if (cut < 0 || trimmed === "/") return { name: trimmed, parent: "" };
  return { name: trimmed.slice(cut + 1), parent: trimmed.slice(0, cut + 1) };
}
