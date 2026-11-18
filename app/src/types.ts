import type { Appearance } from "./appearance";
export type {
  ActivityEvent,
  ActivityKind,
  ActivityQuery,
  AgentCommand,
  AgentKind,
  AgentPresence,
  AgentReport,
  AgentSession,
  AgentSpawn,
  AgentState,
  Subagent,
  AttentionItem,
  AttentionKind,
  AttentionLevel,
  ArchiveResult,
  Authority,
  Branch,
  CheckpointMode,
  EditorTarget,
  Config,
  ConfigIssue,
  Diagnostic,
  DiagnosticLevel,
  ErrorCode,
  FsEntry,
  GitSummary,
  Hello,
  Machine,
  MachineState,
  HookAgent,
  HookDef,
  HookEvent,
  HookMode,
  HookPane,
  HookRun,
  HookWorktree,
  IntegrationLevel,
  IntegrationStatus,
  Integrations,
  IssueLevel,
  LayoutNode,
  MetadataPatch,
  NoticeLevel,
  Pane,
  PaneCreate,
  PaneKind,
  PaneOrigin,
  PredictiveEcho,
  Repo,
  RpcError,
  ScannedSession,
  Snapshot,
  SpaceImported,
  SpawnResult,
  SplitDirection,
  Ownership,
  ProcessInfo,
  Status,
  SystemStats,
  Tab,
  ThemeConfig,
  ThemeFile,
  InsightEvent,
  InsightsReport,
  Worktree,
  WorktreeCreate,
  WorktreeMetadata,
  WorktreeResources,
} from "./generated";

import type { AgentKind } from "./generated";

export type Id = string;

export type SidebarSort = "name" | "recent" | "created" | "attention" | "manual";

/** How the sidebar arranges the same worktrees. A lens never changes worktree state. */
export type SidebarLens = "repo" | "tag" | "focus";

export type WorktreePrefill = { repoId?: Id; tags?: string[] };

export type SidebarMode = "open" | "minimal" | "closed";

export type CoreSection = "worktree" | "git" | "links" | "processes" | "sessions" | "files";

/** A core inspector section, or the id of an addon inspector section. */
export type RightSection = CoreSection | (string & {});

export interface UiState {
  /** A core view, or the id of an addon view. */
  view: "home" | "worktree" | "settings" | (string & {});
  activeWorktreeId: Id | null;
  /** `open` shows the full sidebar at its width, `minimal` a narrow rail, `closed` nothing. */
  leftMode: SidebarMode;
  rightMode: SidebarMode;
  /** Open widths. Minimal and closed keep them for the next open. */
  leftWidth: number;
  rightWidth: number;
  /** The inspector section that the right rail asked to show. */
  rightSection: RightSection | null;
  sidebarSort: SidebarSort;
  lens: SidebarLens;
  showMain: boolean;
  showArchivedInSidebar: boolean;
  /** Collapsed group keys: a repo id in the repository lens, a lens-prefixed key in the others. */
  collapsedRepos: string[];
  collapsedSections: RightSection[];
  hiddenRepos: string[];
  showHiddenRepos: boolean;
  home: HomeOptions;
  /** Worktree ids per repo id, in the order the user dragged them. Used when `sidebarSort` is manual. */
  manualOrder: Record<string, Id[]>;
  repoOrder: Id[];
  /** Pinned worktree ids, in the order that the user pinned them. */
  pinned: Id[];
  appearance: Appearance;
  /** Palette entry keys, most recent first. */
  paletteRecent: string[];
  /** The last time a person had Home in front of them, or had the window focused. The "since you left" summary starts here. */
  homeSeenMs: number | null;
}

export type FilterKind = "repo" | "tag" | "agent" | "archived" | "attention";

export interface Filter {
  kind: FilterKind;
  value: string;
}

/** Which slice of the workspace Home shows. A scope filters; it names no new object. */
export type HomeScope =
  | { kind: "all" }
  | { kind: "repo"; repoId: Id }
  | { kind: "tag"; tag: string };

export interface HomeOptions {
  query: string;
  scope: HomeScope;
  filters: Filter[];
  view: "list" | "board";
  sort: "recent" | "created" | "name";
  group: "tag" | "repo" | "none";
  showArchived: boolean;
}

export type Frame = { seq: number; event: string; data?: unknown };

export const KIND_LABEL: Record<AgentKind, string> = { claude: "Claude", codex: "Codex", pi: "Pi", opencode: "OpenCode" };
