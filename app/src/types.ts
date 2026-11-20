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

export type WorktreePrefill = { repoId?: Id; tags?: string[] };

export type SidebarMode = "open" | "minimal" | "closed";

export type CoreSection = "review" | "git" | "changes" | "processes" | "sessions";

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
  showMain: boolean;
  showArchivedInSidebar: boolean;
  /** The right panel sections that the person closed. Processes and Sessions start closed. */
  closedSections: RightSection[];
  hiddenRepos: string[];
  showHiddenRepos: boolean;
  home: HomeOptions;
  /** Space ids per machine (`orderKey` in sidebarList.ts), in the order the user dragged them. Used when `sidebarSort` is manual. */
  manualOrder: Record<string, Id[]>;
  /** Pinned worktree ids, in the order that the user pinned them. */
  pinned: Id[];
  /** The sidebar groups that the user folded: `inbox`, `pinned`, or the `orderKey` of a machine. */
  foldedGroups: string[];
  appearance: Appearance;
  /** Palette entry keys, most recent first. */
  paletteRecent: string[];
  /** The last time a person had Home in front of them, or had the window focused. The "since you left" summary starts here. */
  homeSeenMs: number | null;
  /** What the Start in screen starts in a new space: the last choice made there. */
  startWith: StartWith;
  sidebar: SidebarDisplay;
}

/** A property of a space that Home filters on. */
export type HomeField = "state" | "agent" | "repo" | "tag" | "machine" | "pr" | "branch" | "active" | "archived";

/** One filter chip: a field, is or is not, then values. Values in one chip are any of; chips are all of. */
export interface HomeChip {
  field: HomeField;
  negate: boolean;
  values: string[];
}

export type HomeGroup = "state" | "repo" | "tag" | "machine" | "none";

export type HomeOrder = "recent" | "created" | "name";

/** A column of a Home row and a line of a Home card. */
export type HomeProperty = "repo" | "branch" | "agents" | "pr" | "tags" | "machine" | "active" | "town" | "ticket" | "diff";

/** What a sidebar row shows besides its name and state glyph. */
export type SidebarProperty = "repo" | "branch" | "agents" | "status";

/** A saved sidebar view: its filter chips, grouping, order and row properties. A view with no order keeps the person's. */
export interface SidebarView {
  id: string;
  name: string;
  chips: HomeChip[];
  group: HomeGroup;
  sort?: SidebarSort;
  properties: SidebarProperty[];
}

/** How the sidebar shows the open spaces. The order is `UiState.sidebarSort`. */
export interface SidebarDisplay {
  /** The view the display started from. The chips, grouping, order or properties can differ from it until saved. */
  view: string;
  chips: HomeChip[];
  group: HomeGroup;
  properties: SidebarProperty[];
  showMain: boolean;
  inboxOnTop: boolean;
  pinnedOnTop: boolean;
  views: SidebarView[];
}

/** A saved filter: a tab across the top of Home. */
export interface HomeView {
  id: string;
  name: string;
  chips: HomeChip[];
  group: HomeGroup;
  order: HomeOrder;
  properties: HomeProperty[];
}

export interface HomeOptions {
  query: string;
  /** The id of the view tab that is selected. The chips and the display below can differ from it until saved. */
  view: string;
  chips: HomeChip[];
  group: HomeGroup;
  order: HomeOrder;
  properties: HomeProperty[];
  layout: "list" | "board";
  showArchived: boolean;
  showEmpty: boolean;
  /** The views that the person saved, after the built-in ones. */
  views: HomeView[];
  /** Group keys whose rows are folded. */
  collapsed: string[];
}

export type Frame = { seq: number; event: string; data?: unknown };

export const KIND_LABEL: Record<AgentKind, string> = { claude: "Claude", codex: "Codex", pi: "Pi", opencode: "OpenCode" };

/** What a new space starts with: a plain terminal, or one agent. */
export type StartWith = "terminal" | AgentKind;
export const START_WITH: readonly StartWith[] = ["terminal", "claude", "codex", "opencode", "pi"];
