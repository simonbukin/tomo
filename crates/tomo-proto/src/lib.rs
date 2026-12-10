//! Wire types shared by `tomod`, the `tomo` CLI, and the Tauri client.
//!
//! Transport: newline-delimited JSON over a Unix domain socket.
//! A client sends [`Request`] frames and receives [`Frame`] frames.
//!
//! Every type marked `#[ts(export)]` is exported to `app/src/generated/`.
//! Run `TOMO_WRITE_TYPES=1 cargo test -p tomo-proto` after a change here;
//! the default test run fails when the generated files are stale.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;
use std::path::PathBuf;
use ts_rs::TS;

pub mod activity;
pub use activity::*;
pub mod insights;
pub use insights::*;

pub mod addons {
    pub mod actions;
    pub mod github;
    pub mod linear;
    pub mod runtime;
    pub mod towns;
    pub mod usage;
}
pub use addons::actions::*;
pub use addons::github::*;
pub use addons::linear::*;
pub use addons::runtime::*;
pub use addons::towns::*;
pub use addons::usage::*;

pub const PROTOCOL_VERSION: u32 = 3;

pub type Id = String;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Request {
    pub id: u64,
    #[serde(flatten)]
    pub call: Call,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(untagged)]
// A frame is built and written to the socket at once, so its size costs one stack move.
// Boxing the event would trade that for an allocation on every event.
#[allow(clippy::large_enum_variant)]
pub enum Frame {
    Response {
        id: u64,
        result: Value,
    },
    Error {
        id: u64,
        error: RpcError,
    },
    Event {
        seq: u64,
        #[serde(flatten)]
        event: Event,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct RpcError {
    pub code: ErrorCode,
    pub message: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum ErrorCode {
    BadRequest,
    NotFound,
    Conflict,
    Git,
    Io,
    Unsupported,
    Internal,
    Aborted,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "method", content = "params", rename_all = "snake_case")]
pub enum Call {
    Hello {
        protocol: u32,
        client: String,
        /// What the caller can take beyond the plain protocol. The answer names the ones that the daemon uses. See
        /// docs/machines.md, "The line".
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        features: Vec<String>,
    },
    Status,
    Subscribe,
    /// Says whether the window of this client shows. While no subscribed client shows a window, the daemon polls
    /// processes and system stats at the rate it uses with no client at all; every event still reaches every client.
    /// A client that never sends it counts as shown.
    ClientVisible {
        visible: bool,
    },
    /// Sends `call` to the daemon of another machine, and gives back its answer with the ids of that machine.
    OnMachine {
        machine: String,
        call: Box<Call>,
    },
    MachineList,
    /// Opens a file or folder of another machine in the editor of this machine, in its remote mode: VS Code and
    /// its forks with `--remote ssh-remote+<target>`, Zed with an `ssh://` URL. Unsupported for another editor.
    OpenOnMachine {
        machine: String,
        path: String,
        #[serde(default)]
        line: Option<u32>,
    },
    /// Adds a machine that this daemon reaches over SSH. `target` is what `ssh` takes, such as `me@studio`.
    MachineAdd {
        name: String,
        target: String,
    },
    MachineRemove {
        name: String,
    },
    /// Dials the machine now, and does not wait for the end of its backoff.
    MachineDial {
        name: String,
    },
    /// Forwards a port of a space on another machine to this Mac, over the SSH connection of the line to that
    /// machine, and gives the address here (`PortForwarded`). A space of this Mac gets its own address. See
    /// docs/machines.md, "Ports".
    PortForward {
        worktree_id: Id,
        port: u16,
    },
    /// Stops the forward of a port of a space on another machine.
    PortUnforward {
        worktree_id: Id,
        port: u16,
    },
    /// The forwards of this daemon.
    PortList,
    ConfigGet,
    ConfigCheck,
    /// Edits one dotted key in config.toml in place and keeps comments. A null `value` removes the key.
    ConfigSet {
        key: String,
        value: Value,
    },
    /// Opens config.toml with `editor_command`, else the default text editor.
    ConfigOpen,
    /// Stops the daemon. Every pane keeps running in its holder, and the next daemon reattaches it.
    DaemonStop,
    /// Stops the daemon and ends every pane.
    DaemonStopKillPanes,
    IntegrationsInstall,
    IntegrationsStatus,
    HookLog {
        limit: Option<usize>,
    },

    RepoList,
    RepoAdd {
        path: PathBuf,
    },
    RepoRemove {
        repo_id: Id,
    },
    /// Fetches the upstream of the main worktree, and fast-forwards it when that is safe.
    RepoSync {
        repo_id: Id,
    },
    RepoClone {
        url: String,
        dest: PathBuf,
    },

    WorktreeList,
    WorktreeRefresh,
    WorktreeCreate(WorktreeCreate),
    WorktreeArchive {
        worktree_id: Id,
        #[serde(default)]
        checkpoint: CheckpointMode,
    },
    WorktreeRestore {
        worktree_id: Id,
    },
    WorktreeOpen {
        worktree_id: Id,
    },
    /// Makes a loose space: a name, and the folder its tabs start in (default: home). It has no tabs until it opens.
    SpaceCreate {
        #[serde(default)]
        name: Option<String>,
        #[serde(default)]
        folder: Option<PathBuf>,
    },
    /// Closes a space: ends the processes of its tabs and removes the tabs. The worktree or the loose space stays.
    SpaceClose {
        worktree_id: Id,
    },
    WorktreeResolve {
        path: PathBuf,
    },
    MetadataGet {
        worktree_id: Id,
    },
    MetadataSet {
        worktree_id: Id,
        patch: MetadataPatch,
    },

    TabCreate {
        worktree_id: Id,
        title: Option<String>,
    },
    TabClose {
        tab_id: Id,
        force: bool,
    },
    TabRename {
        tab_id: Id,
        title: String,
    },
    /// Pins or unpins a tab. Pinned tabs always come before unpinned tabs.
    TabPin {
        tab_id: Id,
        pinned: bool,
    },
    /// Moves a tab to `position` among its worktree's tabs (0-based); the others shift.
    TabMove {
        tab_id: Id,
        position: u32,
    },
    /// Moves a pane next to `target_pane_id` (`place` picks the side, `center` swaps), or into tab `tab_id`.
    PaneMove {
        pane_id: Id,
        #[serde(default)]
        target_pane_id: Option<Id>,
        #[serde(default)]
        tab_id: Option<Id>,
        place: DropPlace,
    },
    TabActivate {
        tab_id: Id,
    },
    /// Reopens the most recently closed tab of the worktree from a bounded stack.
    TabReopen {
        worktree_id: Id,
    },
    LayoutResize {
        tab_id: Id,
        split_id: Id,
        ratio: f64,
    },
    LayoutEqualize {
        tab_id: Id,
    },
    LayoutRotate {
        tab_id: Id,
        split_id: Option<Id>,
    },
    PaneSwap {
        pane_a: Id,
        pane_b: Id,
    },
    PaneZoom {
        pane_id: Option<Id>,
        tab_id: Option<Id>,
    },

    PaneList {
        worktree_id: Option<Id>,
    },
    PaneCreate(PaneCreate),
    PaneSplit {
        pane_id: Id,
        direction: SplitDirection,
        command: Option<Vec<String>>,
    },
    PaneClose {
        pane_id: Id,
        force: bool,
    },
    /// The pane is on screen in a focused window: a `Done` agent there becomes `Idle`, and a `Dead` one counts as seen.
    AgentSeen {
        pane_id: Id,
    },
    PaneFocus {
        pane_id: Id,
    },
    PaneRename {
        pane_id: Id,
        title: Option<String>,
    },
    PaneSend {
        pane_id: Id,
        data_base64: String,
    },
    MessageSend {
        to: String,
        text: String,
    },
    PeerMessage {
        to: String,
        text: String,
        from: Option<MessageFrom>,
    },
    PaneResize {
        pane_id: Id,
        cols: u16,
        rows: u16,
    },
    PaneAttach {
        pane_id: Id,
        /// The caller still shows the output of the pane up to this point. When the daemon still has the bytes after
        /// it, it sends only those, and no paint.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        resume: Option<Resume>,
    },
    PaneDetach {
        pane_id: Id,
    },
    PaneKillTree {
        pane_id: Id,
    },
    /// Ends the idle agent of the pane now and keeps its session to resume. See docs/sleeping-agents.md.
    PaneSleep {
        pane_id: Id,
    },
    /// Resumes the sleeping agent of the pane. A pane that already wakes answers at once.
    PaneWake {
        pane_id: Id,
    },
    /// A pane that is kept awake never sleeps after the idle period.
    PaneKeepAwake {
        pane_id: Id,
        keep: bool,
    },
    /// The terminal as it was when the agent of the pane went to sleep.
    PaneSnapshot {
        pane_id: Id,
    },
    /// What the pane shows now, one string per row. Empty when `[terminal] engine` is `xterm`,
    /// because then the client keeps the screen and the daemon does not.
    PaneScreen {
        pane_id: Id,
    },
    /// The last `lines` (default 8, at most 200) non-empty lines of pane output as plain text.
    PaneTail {
        pane_id: Id,
        #[serde(default)]
        lines: Option<u32>,
    },

    AgentList {
        worktree_id: Option<Id>,
    },
    AgentSpawn(AgentSpawn),
    AgentHook {
        kind: AgentKind,
        pane_id: Id,
        payload: Value,
        at_ms: u64,
    },
    AgentReport(AgentReport),

    Ps {
        worktree_id: Option<Id>,
    },
    ProcessKillTree {
        pid: u32,
    },

    Notify {
        pane_id: Option<Id>,
        worktree_id: Option<Id>,
        level: AttentionLevel,
        message: String,
    },
    AttentionList,
    AttentionNext,
    AttentionView {
        id: Id,
    },
    AttentionClear,

    GitSummary {
        worktree_id: Id,
    },
    /// The files that differ from HEAD in a worktree, with their line counts. Untracked files come last.
    GitChanges {
        worktree_id: Id,
    },
    /// The unified diff of one file of a worktree against HEAD. An untracked file is all added lines.
    GitDiff {
        worktree_id: Id,
        path: String,
    },
    /// Branches of a repository, newest commit first. A remote branch folds into its local branch.
    BranchList {
        repo_id: Id,
        #[serde(default)]
        limit: Option<usize>,
    },
    PrStatus {
        worktree_id: Id,
    },
    /// The open pull requests of other people in the GitHub repositories of Tomo. `refresh` asks GitHub at once.
    ReviewList {
        #[serde(default)]
        refresh: bool,
    },
    /// Makes or updates the worktree of a pull request in the last review list.
    ReviewOpen {
        repo_id: Id,
        number: u64,
    },
    FsList {
        worktree_id: Id,
        rel_path: String,
    },
    /// The files that Git tracks or would track in a worktree, newest change first.
    FsRecent {
        worktree_id: Id,
        #[serde(default)]
        limit: Option<usize>,
    },
    OpenExternal {
        worktree_id: Id,
        rel_path: String,
        target: ExternalTarget,
    },
    /// Whether each path exists on disk, in order. A relative path counts as missing.
    PathsExist {
        paths: Vec<PathBuf>,
    },
    /// Opens an absolute `path` at `line` and `col` in the configured editor.
    OpenLocation {
        path: PathBuf,
        #[serde(default)]
        line: Option<u32>,
        #[serde(default)]
        col: Option<u32>,
    },

    UiStateGet,
    UiStateSet {
        state: Value,
    },

    TownList,
    TownPick,
    /// Facts about one unlocked town: its worktree, branch, status, final commit, PR, and archive date.
    TownHistory {
        slug: String,
    },
    SessionList {
        worktree_id: Id,
        #[serde(default)]
        limit: Option<usize>,
    },
    /// The agent sessions that this machine keeps and that no pane of Tomo runs, newest first. See docs/machines.md,
    /// "Import sessions".
    SessionScan {
        /// The most sessions. The default is 200, the most is 1000.
        #[serde(default)]
        limit: Option<usize>,
        /// Only sessions with activity at or after this time.
        #[serde(default)]
        since_ms: Option<u64>,
    },
    /// Resumes an agent session in a new tab of the space at its folder. A worktree that holds the folder, or a loose
    /// space at the folder, is the space; else a new loose space at the folder.
    SpaceImport {
        kind: AgentKind,
        session_id: String,
        folder: PathBuf,
    },
    /// Starts a search and returns at once. Results arrive as `search_results` events with the same `query_id`,
    /// only on this connection. A new search on the connection cancels the one before it; an empty query only cancels.
    Search {
        query_id: u64,
        query: String,
        /// The sources to search. `None` means all of them.
        #[serde(default)]
        sources: Option<Vec<SearchSource>>,
        /// The most hits of each source. The default is 8.
        #[serde(default)]
        limit: Option<usize>,
        /// The worktree on screen. Its files rank first among equal matches.
        #[serde(default)]
        worktree_id: Option<Id>,
    },
    RuntimeList {
        #[serde(default)]
        worktree_id: Option<Id>,
    },
    ActivityList(ActivityQuery),
    /// Records what the person used in a client, on this machine only. `catalog` names everything there is
    /// to use, so a report can list what nobody used.
    InsightsTrack {
        events: Vec<InsightEvent>,
        #[serde(default)]
        catalog: Option<Vec<String>>,
    },
    InsightsReport {
        since_ms: u64,
    },
    /// The newest events since `since_ms`, newest first. `name` is a glob, such as `menu.*`.
    InsightsEvents {
        since_ms: u64,
        #[serde(default)]
        name: Option<String>,
        #[serde(default)]
        limit: Option<u32>,
    },
    /// A read-only SQL query over the `events` table (`at_ms`, `name`, `source`, `props` as JSON).
    InsightsSql {
        sql: String,
    },
    /// Every theme: the built-in ones, then the files in `<data dir>/themes`.
    ThemeList,
    /// Opens `<data dir>/themes` in the configured editor.
    ThemesOpen,
    CheckpointCreate(CheckpointSpec),
    CheckpointResolve {
        id: Id,
    },
    UsageGet {
        #[serde(default)]
        refresh: bool,
    },
    LinearGet {
        #[serde(default)]
        refresh: bool,
    },
    /// Checks a Linear personal API key, then keeps it in the Keychain.
    LinearLogin {
        key: String,
    },
    LinearLogout,
    /// Recent diagnostics, newest first: what Tomo itself did or noticed.
    DiagnosticsList {
        #[serde(default)]
        limit: Option<u32>,
    },
    /// Machine pressure now: CPU, memory, optional GPU, the daemon's own memory, and the heaviest worktree.
    SystemStats,
    /// Opens a text file of a worktree in an editor pane. `path` is relative to the worktree, or absolute inside it.
    EditorOpen {
        worktree_id: Id,
        path: String,
        #[serde(default)]
        line: Option<u32>,
        #[serde(default)]
        col: Option<u32>,
        #[serde(default)]
        tab_id: Option<Id>,
        /// Opens the diff of the file against HEAD instead of the file.
        #[serde(default)]
        diff: bool,
    },
    /// Keeps the cursor of an editor pane, so that a restart opens the file at the same place.
    EditorCursor {
        pane_id: Id,
        line: u32,
        col: u32,
    },
    /// Reads a UTF-8 text file inside a worktree. Replies with a `FileText`.
    FsRead {
        worktree_id: Id,
        path: String,
    },
    /// Replaces a text file inside a worktree when its version on disk is still `expected_version`.
    /// `null` means that the file must not exist. Replies with a `FileWritten`; a changed file is a `conflict`.
    FsWrite {
        worktree_id: Id,
        path: String,
        content: String,
        expected_version: Option<String>,
    },

    ActionList {
        worktree_id: Id,
    },
    ActionRun {
        worktree_id: Id,
        action_id: String,
    },
    ActionStop {
        worktree_id: Id,
        action_id: String,
    },
    ActionRestart {
        worktree_id: Id,
        action_id: String,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum CheckpointMode {
    #[default]
    Checkpoint,
    RequireClean,
    Discard,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct ArchiveResult {
    pub worktree_id: Id,
    pub branch: Option<String>,
    pub checkpoint_commit: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct WorktreeCreate {
    pub repo_id: Id,
    pub branch: String,
    pub new_branch: bool,
    pub start_ref: Option<String>,
    pub path: Option<PathBuf>,
    /// A hint for the worktree namer when `path` is empty.
    #[serde(default)]
    pub name_hint: Option<String>,
    /// Metadata that the worktree has before `worktree.created` goes out.
    #[serde(default)]
    #[ts(optional)]
    pub metadata: Option<MetadataPatch>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, TS)]
pub struct PaneCreate {
    pub worktree_id: Option<Id>,
    pub tab_id: Option<Id>,
    pub cwd: Option<PathBuf>,
    pub command: Option<Vec<String>>,
    pub title: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct AgentSpawn {
    pub kind: AgentKind,
    pub worktree_id: Option<Id>,
    pub cwd: Option<PathBuf>,
    pub tab_id: Option<Id>,
    pub split_from: Option<Id>,
    pub resume: Option<String>,
    /// Open the agent in a fresh tab named after it instead of the active tab.
    #[serde(default)]
    pub new_tab: bool,
    pub extra_args: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct AgentReport {
    pub pane_id: Id,
    pub kind: AgentKind,
    pub state: Option<AgentState>,
    pub session_ref: Option<String>,
    pub authority: Authority,
    pub at_ms: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum SplitDirection {
    Horizontal,
    Vertical,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum ExternalTarget {
    Finder,
    Editor,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(tag = "event", content = "data", rename_all = "snake_case")]
pub enum Event {
    EndpointsChanged {
        worktree_id: Id,
        endpoints: Vec<RuntimeEndpoint>,
    },
    ActivityAdded {
        event: ActivityEvent,
    },
    AttentionResolved {
        id: Id,
    },
    UsageChanged {
        snapshots: Vec<UsageSnapshot>,
    },
    LinearChanged {
        status: LinearStatus,
    },
    ReposChanged {
        repos: Vec<Repo>,
    },
    WorktreesChanged {
        worktrees: Vec<Worktree>,
    },
    MetadataChanged {
        worktree_id: Id,
        metadata: WorktreeMetadata,
    },
    WorktreeArchiving {
        worktree_id: Id,
    },
    /// A name for the space is being worked out, or that work ended. The autoname addon sends it around its call.
    WorktreeNaming {
        worktree_id: Id,
        naming: bool,
    },
    TabsChanged {
        worktree_id: Id,
        tabs: Vec<Tab>,
    },
    PaneOutput {
        pane_id: Id,
        data_base64: String,
        /// The output offset of the pane after these bytes, counted in this daemon session. A `pane_attach` with
        /// `resume` takes it back.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        offset: Option<u64>,
    },
    PaneChanged {
        pane: Pane,
    },
    PaneExited {
        pane_id: Id,
        exit_code: Option<i32>,
    },
    AgentChanged {
        agent: AgentPresence,
    },
    AgentRemoved {
        pane_id: Id,
    },
    AttentionAdded {
        item: AttentionItem,
    },
    AttentionViewed {
        id: Id,
    },
    AttentionCleared,
    Resources {
        worktrees: Vec<WorktreeResources>,
    },
    FocusRequest {
        worktree_id: Id,
        tab_id: Id,
        pane_id: Id,
    },
    ZoomRequest {
        tab_id: Id,
        pane_id: Option<Id>,
    },
    Notice {
        level: NoticeLevel,
        message: String,
    },
    PeerMessage {
        to: String,
        text: String,
        from: Option<MessageFrom>,
    },
    TownUnlocked {
        unlock: TownUnlock,
    },
    PrChanged {
        worktree_id: Id,
        pr: Option<PullRequest>,
        #[serde(default)]
        prs: Vec<PullRequest>,
    },
    ReviewsChanged {
        reviews: ReviewList,
    },
    HookRan {
        run: HookRun,
    },
    ActionsChanged {
        set: ActionSet,
    },
    ConfigChanged {
        config: Config,
    },
    /// A theme file in `<data dir>/themes` changed. Carries every theme, built-in ones too.
    ThemesChanged {
        themes: Vec<ThemeFile>,
    },
    Diagnostic {
        diagnostic: Diagnostic,
    },
    /// Pushed every few seconds while a client is subscribed.
    SystemStats {
        stats: SystemStats,
    },
    /// A file that an editor pane shows changed on disk, or was deleted. `path` is relative to the worktree.
    FileChanged {
        worktree_id: Id,
        path: String,
    },
    MachinesChanged {
        machines: Vec<Machine>,
    },
    /// All the forwards of this daemon, after a change of one.
    PortsChanged {
        forwards: Vec<PortForward>,
    },
    /// Hits of one source for one `search` call. Sent only to the client that searched. Each frame of a source
    /// holds all its hits so far, best first; `done` marks the last frame of that source.
    SearchResults {
        query_id: u64,
        source: SearchSource,
        hits: Vec<SearchHit>,
        /// Every match found, also the ones past the limit.
        total: u32,
        done: bool,
        /// The machine that found these hits. `None`: this machine.
        #[serde(default)]
        machine: Option<String>,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum SearchSource {
    File,
    Terminal,
    Session,
    Activity,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct SearchHit {
    /// Stable for the same thing across queries.
    pub key: String,
    pub label: String,
    /// The text around a content match, on one line.
    pub snippet: Option<String>,
    pub worktree_id: Option<Id>,
    pub at_ms: Option<u64>,
    pub target: SearchTarget,
}

/// What opening a hit does.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum SearchTarget {
    File { worktree_id: Id, path: String, line: Option<u32> },
    Pane { pane_id: Id },
    /// `pane_id` is the live pane of the session. Without one, opening resumes the session.
    Session { agent: AgentKind, session_id: String, worktree_id: Id, pane_id: Option<Id> },
    Activity { worktree_id: Option<Id>, pane_id: Option<Id> },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum NoticeLevel {
    Info,
    Warning,
    Error,
}

/// One thing Tomo itself did or noticed. Work that the user cares about goes to Activity instead.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct Diagnostic {
    pub at_ms: u64,
    pub level: DiagnosticLevel,
    /// Subsystem: `daemon`, `config`, `usage`, `hooks`, `runtime`, or `integrations`.
    pub source: String,
    pub message: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum DiagnosticLevel {
    Info,
    Warning,
    Error,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, TS)]
pub struct SystemStats {
    pub at_ms: u64,
    /// All cores together, 0 to 100.
    pub cpu_percent: f32,
    pub memory_used_bytes: u64,
    pub memory_total_bytes: u64,
    /// None when the machine does not report GPU utilization.
    pub gpu_percent: Option<f32>,
    /// None on unified memory or when the driver does not report it.
    pub vram_used_bytes: Option<u64>,
    pub vram_total_bytes: Option<u64>,
    pub daemon_rss_bytes: u64,
    /// The worktree with the most resident memory, if any worktree has processes.
    pub top_worktree: Option<WorktreeResources>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct Machine {
    pub name: String,
    pub target: String,
    pub state: MachineState,
    /// Why the last line failed, or why the machine waits.
    pub problem: Option<String>,
    /// The host name and the Tomo version that the machine gave in its hello.
    pub host_name: Option<String>,
    pub version: Option<String>,
    /// The smoothed round trip of the line in milliseconds. Absent while the machine is not connected, and from a
    /// daemon older than this field.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub rtt_ms: Option<u32>,
}

/// A forward of a port of another machine to this Mac. See docs/machines.md, "Ports".
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct PortForward {
    pub machine: String,
    /// The space that asked for the forward, with the prefix of the machine.
    pub worktree_id: Id,
    pub remote_port: u16,
    /// The port on this Mac: the remote port when it was free here, else the next free port. Absent before the first
    /// start.
    pub local_port: Option<u16>,
    pub state: ForwardState,
    /// How the forward goes: on the SSH connection of the line, or on an ssh of its own.
    pub via: Option<ForwardVia>,
    /// Why the forward is not on.
    pub problem: Option<String>,
    /// `http://localhost:<local_port>` while the forward is on.
    pub url: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum ForwardState {
    Starting,
    On,
    /// The line is down. The forward starts again when the line is up.
    Waiting,
    Failed,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum ForwardVia {
    /// `ssh -O forward` on the shared SSH connection of the line.
    Line,
    /// An `ssh -N -L` of its own, when the line shares no connection.
    Ssh,
}

/// The answer to `port_forward`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct PortForwarded {
    pub url: String,
    pub local_port: u16,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum MachineState {
    Connecting,
    Connected,
    NeedsLogin,
    NeedsUpdate,
    Unreachable,
}

pub const MACHINE_SEP: char = '/';

/// A shell command that runs `tomo <args>` on another machine over SSH, with `$T` as the path of `tomo` there.
///
/// sshd gives the command to the login shell of the user, which can be fish. So the outer command is plain
/// `exec /bin/sh -c '…'`, and only sh parses the rest. A non-login command has a short PATH. So sh asks the login
/// shell (`-lc`) where `tomo` is, then an interactive login shell (`-ilc`, for a PATH in `.zshrc` or `.bashrc`).
/// Each probe reads stdin from /dev/null and writes to a file, not a pipe. It stops after 5 s, so a profile that
/// waits, or a child of it that stays alive, cannot hold the dial. The stop is SIGKILL: an interactive shell
/// ignores SIGTERM. Only a line that starts with `/` counts: a profile can print a banner, and `command -v` can
/// print an alias. The folder of `scripts/install.sh` is the last choice.
///
/// The stop kills the probe and all its descendants, which `tree` finds with POSIX `ps` and `awk`. A process group
/// is not possible: dash turns off `set -m` when it has no terminal, and `ssh -T` gives none. The probe stops the
/// timer when it ends, so the timer cannot kill a process that got the same pid later.
pub fn remote_tomo_command(args: &str) -> String {
    let tree = r#"tree() { ps -A -o pid= -o ppid= 2>/dev/null | awk -v r="$1" "{ k[\$2] = k[\$2] \" \" \$1 } END { q = r; while (q != \"\") { n = split(q, a, \" \"); q = \"\"; for (i = 1; i <= n; i++) { print a[i]; q = q k[a[i]] } } }"; }"#;
    let probe = r#"probe() { f=$(mktemp) || return; ( "${SHELL:-/bin/sh}" "$1" "command -v tomo" </dev/null >"$f" 2>/dev/null & p=$!; ( sleep 5; kill -STOP $(tree $p); kill -9 $(tree $p) ) >/dev/null 2>&1 & k=$!; wait $p; kill $(tree $k) 2>/dev/null ); grep "^/" "$f" | tail -n 1; rm -f "$f"; }"#;
    let pick = r#"T=$(probe -lc); [ -x "$T" ] || T=$(probe -ilc); [ -x "$T" ] || T="$HOME/.local/bin/tomo""#;
    format!("exec /bin/sh -c '{tree}; {probe}; {pick}; {args}'")
}

/// ssh adds a dot and 16 characters to the control path for the temporary name of a new socket.
const SSH_TEMP_SUFFIX: usize = 17;
/// The longest path of a Unix socket on macOS: `sun_path` has 104 bytes, with the closing zero.
const SOCKET_PATH_MAX: usize = 103;

/// The socket of the shared SSH connection to `target`, in `<data dir>/ssh`. The name is a hash of the target, so
/// the path stays short. `None` when the path is too long for a socket, or has a `"` that the option cannot quote.
pub fn ssh_control_path(data_dir: &std::path::Path, target: &str) -> Option<PathBuf> {
    let fnv1a = target.bytes().fold(0xcbf2_9ce4_8422_2325_u64, |h, b| (h ^ u64::from(b)).wrapping_mul(0x0100_0000_01b3));
    let path = data_dir.join("ssh").join(format!("{fnv1a:016x}"));
    let text = path.to_str()?;
    (text.len() + SSH_TEMP_SUFFIX <= SOCKET_PATH_MAX && !text.contains('"')).then_some(path)
}

/// The options that let the line to a machine and `tomo machine update` share one SSH connection. The first ssh
/// becomes the master. The others go through it, and it stays 60 s after the last one ends. A master that died
/// leaves a socket that refuses, and ssh then deletes it and dials as before. The quotes keep a space in the path.
pub fn ssh_share_options(data_dir: &std::path::Path, target: &str) -> Vec<String> {
    let Some(path) = ssh_control_path(data_dir, target) else { return vec![] };
    let options = ["ControlMaster=auto".to_string(), format!("ControlPath=\"{}\"", path.display()), "ControlPersist=60".to_string()];
    options.into_iter().flat_map(|o| ["-o".to_string(), o]).collect()
}

pub fn machine_of(id: &str) -> Option<&str> {
    id.split_once(MACHINE_SEP).map(|(m, _)| m)
}

pub fn valid_machine_name(name: &str) -> bool {
    (1..=32).contains(&name.len()) && name.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-') && !name.starts_with('-')
}

/// A point in the output of a pane: the session of the daemon, and the offset in it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Resume {
    pub session_id: Id,
    pub offset: u64,
}

pub const FEATURE_RESUME: &str = "resume";
/// Pane output comes as binary frames, not as base64 in JSON.
pub const FEATURE_BINARY_OUTPUT: &str = "binary_output";
/// With `binary_output`: the frames go through one zstd stream for each line.
pub const FEATURE_ZSTD: &str = "zstd";

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct Hello {
    pub protocol: u32,
    pub version: String,
    pub daemon_pid: u32,
    pub session_id: Id,
    /// Permanent for the data folder of the daemon. Empty from a daemon older than machines.
    #[serde(default)]
    pub machine_id: Option<String>,
    /// The host name of the machine that runs the daemon.
    #[serde(default)]
    pub machine_name: Option<String>,
    /// The features of the hello call that this daemon uses on this connection.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(as = "Option<Vec<String>>", optional)]
    pub features: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct Status {
    pub protocol: u32,
    pub version: String,
    pub daemon_pid: u32,
    pub session_id: Id,
    pub started_at_ms: u64,
    pub socket_path: PathBuf,
    pub data_dir: PathBuf,
    pub repos: usize,
    pub worktrees: usize,
    pub panes: usize,
    pub live_panes: usize,
    pub agents: usize,
    pub clients: usize,
    pub integrations: Integrations,
    /// The home folder of the user that runs the daemon. A file link `~/…` in a pane of that machine starts there.
    /// Absent from an older daemon.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub home: Option<PathBuf>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, TS)]
pub struct Integrations {
    pub claude_hooks: bool,
    pub codex_hooks: bool,
    pub pi_extension: bool,
    /// Absent from a daemon older than OpenCode support.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub opencode_plugin: Option<bool>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum IntegrationLevel {
    Full,
    Partial,
    ProcessOnly,
    Unavailable,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct IntegrationStatus {
    pub kind: AgentKind,
    pub level: IntegrationLevel,
    pub binary: Option<PathBuf>,
    pub lifecycle: bool,
    pub resume: bool,
    pub reason: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct HookDef {
    pub event: String,
    pub command: String,
    /// For `worktree.tags_changed`: run only when this tag is added.
    pub tag: Option<String>,
    pub mode: HookMode,
    pub timeout_s: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum HookMode {
    Async,
    Pane,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct HookRun {
    pub event: String,
    pub command: String,
    pub worktree_id: Option<Id>,
    pub started_at_ms: u64,
    pub duration_ms: u64,
    pub exit_code: Option<i32>,
    pub ok: bool,
    pub output_tail: String,
}

/// Payload every hook receives on stdin. Fields are present when they apply.
#[derive(Debug, Clone, Default, Serialize, Deserialize, TS)]
pub struct HookEvent {
    pub event: String,
    pub at_ms: u64,
    pub worktree: Option<HookWorktree>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub previous_tags: Vec<String>,
    pub pane: Option<HookPane>,
    pub agent: Option<HookAgent>,
    pub attention: Option<AttentionItem>,
    /// Fields that addons add, each under the addon's own top-level key. They sit beside the Core fields on the wire.
    #[serde(flatten, default)]
    #[ts(skip)]
    pub addons: serde_json::Map<String, Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct HookWorktree {
    pub id: Id,
    pub path: PathBuf,
    pub repo_id: Id,
    pub repo_path: PathBuf,
    pub branch: Option<String>,
    pub name: String,
    pub tags: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct HookPane {
    pub id: Id,
    pub tab_id: Id,
    pub cwd: PathBuf,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct HookAgent {
    pub kind: AgentKind,
    pub state: AgentState,
    pub session_ref: Option<String>,
}

/// The events that Core fires. An addon adds its own through `Seams::hook_events` in `tomod`.
pub const HOOK_EVENTS: &[&str] = &[
    "worktree.discovered",
    "worktree.created",
    "worktree.before_archive",
    "worktree.archived",
    "worktree.restored",
    "worktree.tags_changed",
    "pane.created",
    "pane.closed",
    "agent.started",
    "agent.working",
    "agent.waiting",
    "agent.idle",
    "agent.exited",
    "attention.created",
    "checkpoint.created",
    "checkpoint.resolved",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum IssueLevel {
    Warning,
    Error,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct ConfigIssue {
    pub level: IssueLevel,
    pub key: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct Config {
    pub shell: String,
    pub editor_command: Vec<String>,
    pub worktree_parent_dir: Option<PathBuf>,
    #[serde(default)]
    pub branch_prefix: String,
    pub resource_warning_bytes: u64,
    pub scrollback_lines: u32,
    #[serde(default)]
    pub vt_engine: String,
    pub font_family: String,
    pub font_size: u32,
    #[serde(default)]
    pub theme: ThemeConfig,
    pub max_panes_per_tab: u32,
    pub keybindings: BTreeMap<String, String>,
    pub agents: BTreeMap<String, AgentCommand>,
    #[serde(default)]
    pub hooks: Vec<HookDef>,
    #[serde(default)]
    pub notifications: NotificationSettings,
    /// An idle agent sleeps after this many minutes. 0 turns sleeping off.
    #[serde(default = "default_sleep_after_minutes")]
    pub sleep_after_minutes: u32,
    /// When a pane on another machine shows typed keys before their echo comes back.
    #[serde(default)]
    pub predictive_echo: PredictiveEcho,
}

/// `auto` predicts only when the round trip of the line is slow; `always` predicts on every remote pane.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum PredictiveEcho {
    Off,
    #[default]
    Auto,
    Always,
}

fn default_sleep_after_minutes() -> u32 {
    60
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct NotificationSettings {
    /// Desktop notifications while Tomo is not focused.
    pub desktop: bool,
    /// Sounds for rare moments only: a human checkpoint and a rare town unlock.
    pub sounds: bool,
    /// The number of spaces that need you, on the dock icon.
    #[serde(default = "default_true")]
    pub dock_badge: bool,
}

fn default_true() -> bool {
    true
}

impl Default for NotificationSettings {
    fn default() -> Self {
        NotificationSettings { desktop: true, sounds: false, dock_badge: true }
    }
}

/// `[theme]` after validation. Invalid values are already dropped and reported by `config_check`.
/// A theme is CSS: it sets the color tokens on `:root`, and it can set `--ansi-0` to `--ansi-15` for terminals and
/// any rule that changes the shape of the app. `scheme` is `dark` or `light`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct ThemeFile {
    pub name: String,
    pub label: String,
    pub scheme: String,
    pub css: String,
    pub builtin: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct ThemeConfig {
    /// `system`, or the name of a theme from `theme_list`.
    pub name: String,
    /// The theme for a light OS appearance when `name` is `system`.
    pub light: String,
    /// The theme for a dark OS appearance when `name` is `system`.
    pub dark: String,
    /// Token overrides keyed by token name (`bg`, `surface`, ...). Values are `#rgb` or `#rrggbb`.
    pub colors: BTreeMap<String, String>,
    /// The shape, spacing and layout of the window. Unset, the theme's own `look:` hint applies.
    #[serde(default)]
    pub look: Option<Look>,
}

impl Default for ThemeConfig {
    fn default() -> Self {
        ThemeConfig { name: "catppuccin-frappe".into(), light: "slab-light".into(), dark: "catppuccin-frappe".into(), colors: BTreeMap::new(), look: None }
    }
}

/// The shape of the window, apart from its colours: `herdr` has two grounds, pills and a tinted selection; `slab` has
/// one ground, square corners and an inverted selection. Any look works with any theme.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum Look {
    Slab,
    Herdr,
}

/// Where a dragged pane lands relative to a target pane.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum DropPlace {
    Center,
    Left,
    Right,
    Top,
    Bottom,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct AgentCommand {
    pub command: String,
    pub args: Vec<String>,
}

/// What one sync of a repository's main worktree did.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum MainSync {
    UpToDate,
    Forwarded { commits: u32 },
    Skipped { reason: String },
    Failed { message: String },
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct Repo {
    pub id: Id,
    pub path: PathBuf,
    pub name: String,
    pub exists: bool,
    #[serde(default)]
    pub remote_url: Option<String>,
    /// Where a new worktree of this repository goes: `worktree_parent_dir`, else
    /// `~/tomo/worktrees/<repo>`. The daemon owns the rule; a client shows the path.
    #[serde(default)]
    #[ts(optional, type = "string | null")]
    pub worktree_parent: Option<PathBuf>,
    /// `branch_prefix` from the config. A create with an empty branch gets
    /// `<branch_prefix><worktree name>`. The daemon owns the rule; a client shows the name.
    #[serde(default)]
    #[ts(optional, type = "string | null")]
    pub branch_prefix: Option<String>,
}

/// One branch of a repository. A remote branch with no local branch keeps the name of its
/// remote in `remote`, so a client can start a local branch from `<remote>/<name>`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct Branch {
    pub name: String,
    pub remote: Option<String>,
    pub upstream: Option<String>,
    pub committed_at_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct Worktree {
    pub id: Id,
    /// Empty for a loose space.
    pub repo_id: Id,
    #[serde(default)]
    pub kind: SpaceKind,
    pub path: PathBuf,
    pub name: String,
    pub branch: Option<String>,
    pub head: String,
    pub detached: bool,
    pub is_main: bool,
    pub exists: bool,
    pub git: Option<GitSummary>,
    pub metadata: WorktreeMetadata,
    pub last_active_ms: Option<u64>,
    #[serde(default)]
    pub first_seen_ms: Option<u64>,
    #[serde(default)]
    pub archived_at_ms: Option<u64>,
    #[serde(default)]
    pub archiving: bool,
    pub tab_count: usize,
    pub pane_count: usize,
}

/// A worktree space has a git checkout of a project. A loose space is a name and a folder, and each tab can be
/// anywhere.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum SpaceKind {
    #[default]
    Worktree,
    Loose,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, TS)]
pub struct GitSummary {
    pub branch: Option<String>,
    pub head: String,
    pub detached: bool,
    pub dirty: bool,
    pub files_changed: u32,
    pub untracked: u32,
    #[serde(default)]
    pub conflicts: u32,
    pub insertions: u32,
    pub deletions: u32,
    pub ahead: Option<u32>,
    pub behind: Option<u32>,
    pub upstream: Option<String>,
}

/// How a file differs from HEAD, as the one letter of `git status`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum FileChange {
    Modified,
    Added,
    Deleted,
    Renamed,
    Conflicted,
    Untracked,
}

/// One file of `GitChanges`. An untracked file has no line counts.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct ChangedFile {
    /// Relative to the worktree root.
    pub path: String,
    pub change: FileChange,
    pub insertions: u32,
    pub deletions: u32,
}

/// The answer of `GitDiff`: the unified diff text and its line counts. `diff` is empty when the file has no change.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct FileDiff {
    pub path: String,
    pub diff: String,
    pub insertions: u32,
    pub deletions: u32,
    /// True when git found a binary file, which has no lines to show.
    pub binary: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct WorktreeMetadata {
    pub display_name: Option<String>,
    #[serde(default)]
    pub tags: Vec<String>,
    /// The name of a Lucide icon that stands for the space in place of its letter.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub icon: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, TS)]
pub struct MetadataPatch {
    #[serde(default, with = "double_option")]
    #[ts(optional, type = "string | null")]
    pub display_name: Option<Option<String>>,
    #[serde(default)]
    #[ts(optional)]
    pub tags: Option<Vec<String>>,
    #[serde(default, with = "double_option")]
    #[ts(optional, type = "string | null")]
    pub icon: Option<Option<String>>,
}

mod double_option {
    use serde::{Deserialize, Deserializer, Serialize, Serializer};
    pub fn serialize<T: Serialize, S: Serializer>(v: &Option<Option<T>>, s: S) -> Result<S::Ok, S::Error> {
        match v {
            Some(inner) => inner.serialize(s),
            None => s.serialize_none(),
        }
    }
    pub fn deserialize<'de, T: Deserialize<'de>, D: Deserializer<'de>>(d: D) -> Result<Option<Option<T>>, D::Error> {
        Option::<T>::deserialize(d).map(Some)
    }
}

impl MetadataPatch {
    pub fn apply(&self, base: &WorktreeMetadata) -> WorktreeMetadata {
        WorktreeMetadata {
            display_name: self.display_name.clone().unwrap_or_else(|| base.display_name.clone()),
            tags: self.tags.clone().unwrap_or_else(|| base.tags.clone()),
            icon: self.icon.clone().unwrap_or_else(|| base.icon.clone()),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct Tab {
    pub id: Id,
    pub worktree_id: Id,
    pub title: String,
    pub position: i64,
    pub layout: LayoutNode,
    pub active_pane_id: Option<Id>,
    pub is_active: bool,
    /// A pinned tab sorts before every unpinned tab and draws as an icon.
    #[serde(default)]
    pub pinned: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum LayoutNode {
    Leaf { pane_id: Id },
    Split { id: Id, direction: SplitDirection, ratio: f64, first: Box<LayoutNode>, second: Box<LayoutNode> },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum PaneOrigin {
    Live,
    Restored,
    Resumed,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct Pane {
    pub id: Id,
    pub tab_id: Id,
    pub worktree_id: Id,
    pub title: String,
    pub user_title: Option<String>,
    pub cwd: PathBuf,
    pub cols: u16,
    pub rows: u16,
    pub pid: Option<u32>,
    pub live: bool,
    pub origin: PaneOrigin,
    pub exit_code: Option<i32>,
    pub agent: Option<AgentPresence>,
    pub created_at_ms: u64,
    #[serde(default)]
    pub source: Option<PaneSource>,
    /// Command line of the newest child of the pane's shell, for icons and titles.
    #[serde(default)]
    pub process_cmd: Option<String>,
    #[serde(default)]
    pub kind: PaneKind,
    /// The file and cursor of an editor surface.
    #[serde(default)]
    pub editor: Option<EditorTarget>,
    /// The exit code of the command of a pane-mode hook, when it has exited. Memory only.
    #[serde(default)]
    pub hook_exit_code: Option<i32>,
    /// The agent of this pane never sleeps after the idle period.
    #[serde(default)]
    pub keep_awake: bool,
}

/// The saved terminal of a sleeping pane: its output bytes and the size that they were drawn at.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct PaneSnapshot {
    pub cols: u16,
    pub rows: u16,
    pub data_base64: String,
}

/// A file of the worktree and a 1-based cursor position.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct EditorTarget {
    /// Relative to the worktree root.
    pub path: String,
    pub line: u32,
    pub col: u32,
    /// The pane shows the diff of the file against HEAD, not the file.
    #[serde(default)]
    pub diff: bool,
}

/// The text of a file and its version. The version changes when the bytes change, and only then.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct FileText {
    pub path: String,
    pub content: String,
    pub version: String,
    pub mtime_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct FileWritten {
    pub version: String,
    pub mtime_ms: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum PaneKind {
    #[default]
    Terminal,
    /// A pane of this kind comes from an older Tomo. The daemon removes it at restore.
    Browser,
    Editor,
}

impl PaneKind {
    /// An editor is a surface in the GUI: it has no PTY, no shell, and no pid.
    pub fn has_pty(self) -> bool {
        self == PaneKind::Terminal
    }
}

/// What started a pane, as the spawner names it. Core keeps it in memory only and never reads `kind`,
/// so a restored or reopened pane has no source.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct PaneSource {
    /// The owner: the addon that started the pane.
    pub kind: String,
    /// The owner's id for the thing that runs.
    pub id: String,
    /// A name for people: titles, endpoint labels, toasts.
    pub label: String,
}

/// One agent conversation stored by the agent itself, rooted at a worktree.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct AgentSession {
    pub kind: AgentKind,
    pub id: String,
    pub title: Option<String>,
    pub branch: Option<String>,
    pub updated_at_ms: u64,
    pub turns: u32,
    pub path: PathBuf,
}

/// An agent session that `session_scan` found, with the folder that it ran in.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct ScannedSession {
    pub kind: AgentKind,
    /// The id of the agent, not of Tomo. It is not under the key `id`, so the id rewrite of a machine leaves it.
    pub session_id: String,
    pub folder: PathBuf,
    pub folder_exists: bool,
    pub title: Option<String>,
    pub branch: Option<String>,
    pub updated_at_ms: u64,
    pub turns: u32,
    /// The space that `space_import` uses: a worktree that holds the folder, or a loose space at the folder.
    pub worktree_id: Option<Id>,
}

/// The reply of `space_import`.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct SpaceImported {
    pub worktree: Worktree,
    /// The import made a new loose space.
    pub created: bool,
    pub spawn: SpawnResult,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum AgentKind {
    Claude,
    Codex,
    Pi,
    #[serde(rename = "opencode")]
    OpenCode,
}

impl AgentKind {
    pub fn label(self) -> &'static str {
        match self {
            AgentKind::Claude => "Claude",
            AgentKind::Codex => "Codex",
            AgentKind::Pi => "Pi",
            AgentKind::OpenCode => "OpenCode",
        }
    }

    pub fn all() -> [AgentKind; 4] {
        [AgentKind::Claude, AgentKind::Codex, AgentKind::Pi, AgentKind::OpenCode]
    }
}

impl std::str::FromStr for AgentKind {
    type Err = String;
    fn from_str(s: &str) -> Result<Self, Self::Err> {
        match s.to_ascii_lowercase().as_str() {
            "claude" => Ok(AgentKind::Claude),
            "codex" => Ok(AgentKind::Codex),
            "pi" => Ok(AgentKind::Pi),
            "opencode" => Ok(AgentKind::OpenCode),
            other => Err(format!("unknown agent kind: {other}")),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum AgentState {
    Working,
    Waiting,
    /// The turn finished and nobody has looked at the pane since. Seeing the pane makes it `Idle`.
    Done,
    Idle,
    /// The agent process ended by itself with a failure. See docs/agent-states.md.
    Dead,
    /// The agent ended as someone asked. It has no mark.
    Exited,
    Unknown,
}

impl AgentState {
    pub fn glyph(self) -> &'static str {
        match self {
            AgentState::Working => "●",
            AgentState::Waiting => "◉",
            AgentState::Done => "✓",
            AgentState::Idle => "○",
            AgentState::Dead => "✕",
            AgentState::Exited => "×",
            AgentState::Unknown => "?",
        }
    }

    pub fn name(self) -> &'static str {
        match self {
            AgentState::Working => "working",
            AgentState::Waiting => "waiting",
            AgentState::Done => "done",
            AgentState::Idle => "idle",
            AgentState::Dead => "dead",
            AgentState::Exited => "exited",
            AgentState::Unknown => "unknown",
        }
    }
}

/// Lower number = stronger authority. See PRD §14.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum Authority {
    Lifecycle = 1,
    Report = 2,
    Screen = 3,
    Heuristic = 4,
    Unknown = 5,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct MessageFrom {
    pub reply_to: String,
    pub space: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct AgentPresence {
    pub pane_id: Id,
    pub worktree_id: Id,
    pub kind: AgentKind,
    pub state: AgentState,
    pub session_ref: Option<String>,
    pub authority: Authority,
    pub updated_at_ms: u64,
    pub pid: Option<u32>,
    /// The state comes from the CPU fallback, because this agent process sent no hook event.
    #[serde(default)]
    pub estimated: bool,
    /// Someone looked at the pane since the state last changed. It ranks a seen `Dead` below `Working`.
    #[serde(default)]
    pub seen: bool,
    /// Helper agents that this agent started and that still matter to the current turn.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(as = "Option<Vec<Subagent>>", optional)]
    pub subagents: Vec<Subagent>,
    /// Tomo ended the idle agent process and keeps its session, or it resumes the session now.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub sleep: Option<Sleep>,
    /// What a working agent does now: its last tool call in a few words, such as `Edit src/app.ts`. Only a working
    /// agent has one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub activity: Option<String>,
}

/// An agent that sleeps: its process ended after a long idle period, and a key resumes its session.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum Sleep {
    Asleep,
    /// The resume line is typed; the first hook event of the agent ends this.
    Waking,
}

/// A helper agent that an agent started, such as a Claude Code subagent. The provider maps its own hook
/// events onto this shape, so Core keeps one list for every provider.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct Subagent {
    /// The provider's id for the subagent. It is null from the launch until the provider reports the start.
    pub id: Option<String>,
    /// The kind of helper, for example `Explore`.
    pub label: String,
    /// The task that the parent gave it.
    pub description: Option<String>,
    /// `working`, `waiting`, or `exited` when it is done.
    pub state: AgentState,
    pub started_at_ms: u64,
    /// The last event of this subagent. One silent for 30 minutes under an idle parent is dropped.
    #[serde(default)]
    pub updated_at_ms: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum Ownership {
    Owned,
    Observed,
    Unknown,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct ProcessInfo {
    pub pid: u32,
    pub ppid: Option<u32>,
    pub name: String,
    pub cmd: String,
    pub cwd: Option<PathBuf>,
    pub cpu_percent: f32,
    pub rss_bytes: u64,
    pub start_time_s: u64,
    pub worktree_id: Option<Id>,
    pub pane_id: Option<Id>,
    pub ownership: Ownership,
    pub depth: u32,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, TS)]
pub struct WorktreeResources {
    pub worktree_id: Id,
    pub cpu_percent: f32,
    pub rss_bytes: u64,
    pub process_count: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum AttentionLevel {
    Attention,
    Info,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct AttentionItem {
    pub id: Id,
    pub worktree_id: Id,
    pub pane_id: Option<Id>,
    pub level: AttentionLevel,
    pub message: String,
    pub created_at_ms: u64,
    pub viewed_at_ms: Option<u64>,
    #[serde(default)]
    pub kind: AttentionKind,
    #[serde(default)]
    pub url: Option<String>,
    #[serde(default)]
    pub agent_kind: Option<AgentKind>,
    #[serde(default)]
    pub resolved_at_ms: Option<u64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum AttentionKind {
    #[default]
    Waiting,
    /// An agent asked a human to review or decide. Created by `tomo checkpoint`.
    Checkpoint,
    /// A process that a pane source started exited, and Tomo did not stop it. The owner of the source raises it; today only Actions do.
    Crash,
}

/// `tomo checkpoint`: an explicit request for human review or a decision.
#[derive(Debug, Clone, Default, Serialize, Deserialize, TS)]
pub struct CheckpointSpec {
    pub message: String,
    #[serde(default)]
    pub url: Option<String>,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub worktree_id: Option<Id>,
    #[serde(default)]
    pub pane_id: Option<Id>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct FsEntry {
    pub name: String,
    pub rel_path: String,
    pub is_dir: bool,
    pub size: u64,
    /// Modification time in milliseconds since the epoch; 0 when the metadata read fails.
    #[serde(default)]
    pub modified_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct SpawnResult {
    pub pane: Pane,
    pub tab: Tab,
    pub agent: Option<AgentPresence>,
}

/// The reply of a call that makes a pane: `pane_create` and `pane_split`.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct PaneResult {
    pub pane: Pane,
    pub tab: Tab,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct WorktreeOpened {
    pub worktree: Worktree,
    pub tabs: Vec<Tab>,
}

/// The Core part of the `subscribe` snapshot.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct CoreSnapshot {
    pub status: Status,
    pub config: Config,
    pub repos: Vec<Repo>,
    pub worktrees: Vec<Worktree>,
    pub tabs: Vec<Tab>,
    pub panes: Vec<Pane>,
    pub agents: Vec<AgentPresence>,
    pub attention: Vec<AttentionItem>,
    pub resources: Vec<WorktreeResources>,
    /// Absent from a daemon older than machines.
    #[serde(default)]
    #[ts(as = "Option<Vec<Machine>>", optional)]
    pub machines: Vec<Machine>,
    /// Absent from a daemon older than port forwards.
    #[serde(default)]
    #[ts(as = "Option<Vec<PortForward>>", optional)]
    pub forwards: Vec<PortForward>,
    #[ts(type = "unknown")]
    pub ui_state: Value,
}

/// What `subscribe` returns: everything a client needs to render. Core builds `core`, and `tomod` `dispatch.rs` adds the addon fields. On the wire every field is top level.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct Snapshot {
    #[serde(flatten)]
    pub core: CoreSnapshot,
    #[serde(default)]
    pub usage: Vec<UsageSnapshot>,
    #[serde(default)]
    pub actions: Vec<ActionSet>,
    #[serde(default)]
    pub endpoints: Vec<RuntimeEndpoint>,
    #[serde(default)]
    pub linear: LinearStatus,
}

/// Where `tomo hook` keeps an agent hook event when the daemon is down, one `Call::AgentHook` as JSON per line.
/// The daemon replays it at start. See docs/agent-states.md, rule 6.
pub const HOOK_SPOOL: &str = "hook-spool.jsonl";
/// `tomo hook` stops adding to the spool at this size.
pub const HOOK_SPOOL_MAX_BYTES: u64 = 1024 * 1024;
/// A payload field longer than this is left out of the spool: a tool input can be a whole file, and the state
/// rules read only short fields such as the event name, the ids, and the notification type.
const SPOOL_FIELD_MAX: usize = 1024;

/// The spool line for a hook event, with its long payload fields left out.
pub fn hook_spool_line(kind: AgentKind, pane_id: &str, payload: &serde_json::Value, at_ms: u64) -> String {
    let short = match payload {
        serde_json::Value::Object(map) => serde_json::Value::Object(map.iter().filter(|(_, v)| v.to_string().len() <= SPOOL_FIELD_MAX).map(|(k, v)| (k.clone(), v.clone())).collect()),
        other => other.clone(),
    };
    let call = Call::AgentHook { kind, pane_id: pane_id.to_string(), payload: short, at_ms };
    serde_json::to_string(&call).unwrap_or_default()
}

pub fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// The epoch milliseconds of a UTC time such as `2026-10-13T14:05:22Z` or `2026-10-13T14:05:22.123Z`.
/// Days from the civil date: http://howardhinnant.github.io/date_algorithms.html#days_from_civil
pub fn utc_ms(text: &str) -> Option<u64> {
    let text = text.strip_suffix('Z')?;
    let (date, time) = text.split_once('T')?;
    let mut d = date.splitn(3, '-').map(str::parse::<i64>);
    let (y, m, day) = (d.next()?.ok()?, d.next()?.ok()?, d.next()?.ok()?);
    let (clock, fraction) = time.split_once('.').unwrap_or((time, ""));
    let mut t = clock.splitn(3, ':').map(str::parse::<i64>);
    let (h, min, s) = (t.next()?.ok()?, t.next()?.ok()?, t.next()?.ok()?);
    let ms: i64 = format!("{fraction:0<3}").get(..3)?.parse().ok()?;
    let valid = (1..=12).contains(&m) && (1..=31).contains(&day) && h < 24 && min < 60 && s < 61;
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let doy = (153 * (m + if m > 2 { -3 } else { 9 }) + 2) / 5 + day - 1;
    let days = era * 146_097 + yoe * 365 + yoe / 4 - yoe / 100 + doy - 719_468;
    let total = ((days * 24 + h) * 60 + min) * 60_000 + s * 1000 + ms;
    (valid && total >= 0).then_some(total as u64)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_shared_ssh_connection_has_a_short_quoted_socket_path_or_none() {
        let home = std::path::Path::new("/Users/someone/Library/Application Support/tomo");
        let path = ssh_control_path(home, "me@studio").unwrap();
        assert_eq!(path.parent(), Some(home.join("ssh").as_path()));
        assert_eq!(path, ssh_control_path(home, "me@studio").unwrap(), "the same target has the same socket");
        assert_ne!(path, ssh_control_path(home, "me@studio2").unwrap());
        let options = ssh_share_options(home, "me@studio");
        assert_eq!(options[..2], ["-o", "ControlMaster=auto"]);
        assert_eq!(options[3], format!("ControlPath=\"{}\"", path.display()), "the quotes keep the space");
        assert_eq!(options[4..], ["-o", "ControlPersist=60"]);
        let deep = std::path::PathBuf::from(format!("/Users/{}/tomo", "x".repeat(60)));
        assert_eq!(ssh_control_path(&deep, "me@studio"), None, "a socket path has at most 103 bytes");
        assert!(ssh_share_options(&deep, "me@studio").is_empty(), "no sharing, but the line still works");
        assert_eq!(ssh_control_path(std::path::Path::new("/tmp/a\"b"), "me@studio"), None);
    }

    #[test]
    fn utc_ms_reads_github_and_linear_times() {
        assert_eq!(utc_ms("1970-01-01T00:00:00Z"), Some(0));
        assert_eq!(utc_ms("2026-10-13T14:05:22Z"), Some(1_791_900_322_000));
        assert_eq!(utc_ms("2026-10-13T14:05:22.5Z"), Some(1_791_900_322_500));
        assert_eq!(utc_ms("2024-02-29T23:59:59.999Z"), Some(1_709_251_199_999));
        assert_eq!(utc_ms("2026-10-13T14:05:22+02:00"), None);
        assert_eq!(utc_ms("2026-13-01T00:00:00Z"), None);
        assert_eq!(utc_ms(""), None);
    }

    #[test]
    fn request_round_trips_with_tagged_method() {
        let req = Request { id: 7, call: Call::PaneResize { pane_id: "p".into(), cols: 80, rows: 24 } };
        let text = serde_json::to_string(&req).unwrap();
        assert!(text.contains("\"method\":\"pane_resize\""));
        let back: Request = serde_json::from_str(&text).unwrap();
        assert_eq!(back.id, 7);
    }

    #[test]
    fn metadata_patch_distinguishes_unset_from_clear() {
        let base = WorktreeMetadata { display_name: Some("a".into()), tags: vec!["x".into()], icon: Some("rocket".into()) };
        let cleared: MetadataPatch = serde_json::from_str(r#"{"display_name": null}"#).unwrap();
        assert_eq!(cleared.apply(&base), WorktreeMetadata { display_name: None, tags: vec!["x".into()], icon: Some("rocket".into()) });
        let tagged: MetadataPatch = serde_json::from_str(r#"{"tags": ["merged"]}"#).unwrap();
        assert_eq!(tagged.apply(&base), WorktreeMetadata { display_name: Some("a".into()), tags: vec!["merged".into()], icon: Some("rocket".into()) });
        let lettered: MetadataPatch = serde_json::from_str(r#"{"icon": null}"#).unwrap();
        assert_eq!(lettered.apply(&base).icon, None, "a null icon goes back to the letter");
    }

    #[test]
    fn a_spool_line_keeps_the_short_fields_and_replays_as_the_same_call() {
        let payload = serde_json::json!({ "hook_event_name": "Stop", "session_id": "s1", "tool_input": "x".repeat(5000) });
        let line = hook_spool_line(AgentKind::Claude, "p1", &payload, 42);
        assert!(line.len() < 300, "the long tool input is left out");
        match serde_json::from_str::<Call>(&line).unwrap() {
            Call::AgentHook { kind, pane_id, payload, at_ms } => {
                assert_eq!((kind, pane_id.as_str(), at_ms), (AgentKind::Claude, "p1", 42));
                assert_eq!(payload, serde_json::json!({ "hook_event_name": "Stop", "session_id": "s1" }));
            }
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn frame_event_serializes_flat() {
        let f = Frame::Event { seq: 3, event: Event::AttentionCleared };
        let text = serde_json::to_string(&f).unwrap();
        assert_eq!(text, r#"{"seq":3,"event":"attention_cleared"}"#);
    }
}

#[cfg(test)]
mod bindings {
    use super::*;
    use std::path::Path;

    const HEADER: &str = "// GENERATED FROM tomo-proto. DO NOT EDIT.\n// Run: TOMO_WRITE_TYPES=1 cargo test -p tomo-proto\n\n";

    fn export_all(dir: &Path) {
        std::fs::create_dir_all(dir).unwrap();
        std::env::set_var("TS_RS_EXPORT_DIR", dir);
        let cfg = ts_rs::Config::from_env().with_large_int("number");
        Snapshot::export_all(&cfg).unwrap();
        Event::export_all(&cfg).unwrap();
        HookEvent::export_all(&cfg).unwrap();
        IntegrationStatus::export_all(&cfg).unwrap();
        ConfigIssue::export_all(&cfg).unwrap();
        PrStatusResult::export_all(&cfg).unwrap();
        LinearViewer::export_all(&cfg).unwrap();
        ReviewList::export_all(&cfg).unwrap();
        ReviewOpened::export_all(&cfg).unwrap();
        MainSync::export_all(&cfg).unwrap();
        Town::export_all(&cfg).unwrap();
        TownHistory::export_all(&cfg).unwrap();
        FsEntry::export_all(&cfg).unwrap();
        FileText::export_all(&cfg).unwrap();
        FileWritten::export_all(&cfg).unwrap();
        ProcessInfo::export_all(&cfg).unwrap();
        PaneResult::export_all(&cfg).unwrap();
        PaneSnapshot::export_all(&cfg).unwrap();
        WorktreeOpened::export_all(&cfg).unwrap();
        SpawnResult::export_all(&cfg).unwrap();
        MetadataPatch::export_all(&cfg).unwrap();
        WorktreeCreate::export_all(&cfg).unwrap();
        PaneCreate::export_all(&cfg).unwrap();
        AgentSpawn::export_all(&cfg).unwrap();
        AgentReport::export_all(&cfg).unwrap();
        RpcError::export_all(&cfg).unwrap();
        Hello::export_all(&cfg).unwrap();
        Machine::export_all(&cfg).unwrap();
        PortForward::export_all(&cfg).unwrap();
        PortForwarded::export_all(&cfg).unwrap();
        ArchiveResult::export_all(&cfg).unwrap();
        AgentSession::export_all(&cfg).unwrap();
        ScannedSession::export_all(&cfg).unwrap();
        SpaceImported::export_all(&cfg).unwrap();
        DropPlace::export_all(&cfg).unwrap();
        NotificationSettings::export_all(&cfg).unwrap();
        ThemeConfig::export_all(&cfg).unwrap();
        ActivityEvent::export_all(&cfg).unwrap();
        ActivityQuery::export_all(&cfg).unwrap();
        InsightsReport::export_all(&cfg).unwrap();
        InsightEvent::export_all(&cfg).unwrap();
        InsightsTable::export_all(&cfg).unwrap();
        ThemeFile::export_all(&cfg).unwrap();
        CoreActivity::export_all(&cfg).unwrap();
        ActionActivity::export_all(&cfg).unwrap();
        RuntimeActivity::export_all(&cfg).unwrap();
        GitHubActivity::export_all(&cfg).unwrap();
        CheckpointSpec::export_all(&cfg).unwrap();
        UsageSnapshot::export_all(&cfg).unwrap();
        RuntimeEndpoint::export_all(&cfg).unwrap();
        ActionRunResult::export_all(&cfg).unwrap();
        CheckpointMode::export_all(&cfg).unwrap();
        Diagnostic::export_all(&cfg).unwrap();
        DiagnosticLevel::export_all(&cfg).unwrap();
        SystemStats::export_all(&cfg).unwrap();
        Branch::export_all(&cfg).unwrap();
        ChangedFile::export_all(&cfg).unwrap();
        FileDiff::export_all(&cfg).unwrap();
        let mut names: Vec<String> = std::fs::read_dir(dir)
            .unwrap()
            .filter_map(|e| e.ok())
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .filter(|n| n.ends_with(".ts") && n != "index.ts")
            .collect();
        names.sort();
        for name in &names {
            let path = dir.join(name);
            let body = std::fs::read_to_string(&path).unwrap();
            std::fs::write(&path, format!("{HEADER}{body}")).unwrap();
        }
        let index: String = names.iter().map(|n| format!("export * from \"./{}\";\n", n.trim_end_matches(".ts"))).collect();
        std::fs::write(dir.join("index.ts"), format!("{HEADER}{index}")).unwrap();
    }

    fn snapshot(dir: &Path) -> std::collections::BTreeMap<String, String> {
        std::fs::read_dir(dir)
            .map(|rd| {
                rd.filter_map(|e| e.ok())
                    .filter(|e| e.path().extension().is_some_and(|x| x == "ts"))
                    .map(|e| (e.file_name().to_string_lossy().into_owned(), std::fs::read_to_string(e.path()).unwrap_or_default()))
                    .collect()
            })
            .unwrap_or_default()
    }

    #[test]
    fn generated_typescript_bindings_are_fresh() {
        let target = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../app/src/generated");
        let tmp = std::env::temp_dir().join(format!("tomo-proto-bindings-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&tmp);
        export_all(&tmp);
        if std::env::var_os("TOMO_WRITE_TYPES").is_some() {
            let _ = std::fs::remove_dir_all(&target);
            std::fs::create_dir_all(&target).unwrap();
            for (name, body) in snapshot(&tmp) {
                std::fs::write(target.join(name), body).unwrap();
            }
        }
        let expected = snapshot(&tmp);
        let actual = snapshot(&target);
        let _ = std::fs::remove_dir_all(&tmp);
        assert_eq!(actual, expected, "app/src/generated is stale; run TOMO_WRITE_TYPES=1 cargo test -p tomo-proto");
    }
}

#[cfg(test)]
mod addon_activity_kinds {
    use super::*;

    #[test]
    fn addon_kinds_keep_their_stored_strings() {
        let kinds: Vec<ActivityKind> = vec![
            ActionActivity::Started.into(),
            ActionActivity::Stopped.into(),
            ActionActivity::Completed.into(),
            ActionActivity::Crashed.into(),
            RuntimeActivity::EndpointDiscovered.into(),
            GitHubActivity::PrMerged.into(),
        ];
        assert_eq!(
            kinds.iter().map(ActivityKind::as_str).collect::<Vec<_>>(),
            ["action_started", "action_stopped", "action_completed", "action_crashed", "endpoint_discovered", "pr_merged"]
        );
    }
}

#[cfg(test)]
mod remote_command_tests {
    use super::remote_tomo_command;
    use std::path::{Path, PathBuf};
    use std::process::Command;

    /// A home with a fake `tomo` in `bin`, and the given startup files.
    fn home(name: &str, files: &[(&str, &str)]) -> PathBuf {
        let home = std::env::temp_dir().join(format!("tomo-remote-cmd-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&home);
        std::fs::create_dir_all(home.join("bin")).unwrap();
        let tomo = home.join("bin/tomo");
        std::fs::write(&tomo, "#!/bin/sh\necho \"tomo at $0\"\n").unwrap();
        std::fs::set_permissions(&tomo, std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
        for (file, text) in files {
            std::fs::write(home.join(file), text.replace("$BIN", &home.join("bin").to_string_lossy())).unwrap();
        }
        home
    }

    /// A machine without this shell skips the case: Ubuntu has no zsh by default.
    fn missing(shell: &str) -> bool {
        let gone = !Path::new(shell).exists();
        if gone {
            eprintln!("skip: {shell} does not exist on this machine");
        }
        gone
    }

    /// Runs the command as sshd does: the login shell of the user with `-c`.
    fn run(login: &str, shell_var: Option<&str>, home: &Path) -> String {
        let mut cmd = Command::new(login);
        cmd.arg("-c").arg(remote_tomo_command(r#"exec "$T""#)).env_clear().env("HOME", home).env("PATH", "/usr/bin:/bin");
        if let Some(shell) = shell_var {
            cmd.env("SHELL", shell);
        }
        let out = cmd.output().unwrap();
        String::from_utf8_lossy(&out.stdout).trim().to_string()
    }

    fn found(home: &Path) -> String {
        format!("tomo at {}", home.join("bin/tomo").display())
    }

    #[test]
    fn a_login_profile_gives_the_path() {
        if missing("/bin/zsh") {
            return;
        }
        let h = home("zprofile", &[(".zprofile", "export PATH=\"$BIN:$PATH\"\n"), (".zshrc", "")]);
        assert_eq!(run("/bin/zsh", Some("/bin/zsh"), &h), found(&h));
    }

    #[test]
    fn a_path_in_zshrc_only_is_found_by_the_interactive_probe() {
        if missing("/bin/zsh") {
            return;
        }
        let h = home("zshrc", &[(".zshrc", "export PATH=\"$BIN:$PATH\"\n")]);
        assert_eq!(run("/bin/zsh", Some("/bin/zsh"), &h), found(&h));
    }

    #[test]
    fn a_banner_an_error_and_an_alias_do_not_count() {
        let profile = "echo Welcome to the box\necho oops >&2\nexport PATH=\"$BIN:$PATH\"\n";
        if !missing("/bin/zsh") {
            let h = home("banner", &[(".zprofile", profile), (".zshrc", "alias tomo=/nope\necho rc banner\n")]);
            assert_eq!(run("/bin/zsh", Some("/bin/zsh"), &h), found(&h));
        }
        if !missing("/bin/bash") {
            let h = home("bash", &[(".bash_profile", profile)]);
            assert_eq!(run("/bin/bash", Some("/bin/bash"), &h), found(&h));
        }
    }

    #[test]
    fn a_profile_that_reads_stdin_does_not_wait() {
        if missing("/bin/zsh") {
            return;
        }
        let h = home("stdin", &[(".zprofile", "read answer\nexport PATH=\"$BIN:$PATH\"\n"), (".zshrc", "")]);
        assert_eq!(run("/bin/zsh", Some("/bin/zsh"), &h), found(&h));
    }

    /// sh fills SHELL from the user database when it is not set, so the probe asks the real login shell.
    #[test]
    fn with_no_shell_variable_the_login_shell_of_the_user_answers() {
        let path = "PATH=\"$BIN:$PATH\"; export PATH\n";
        let h = home("noshell", &[(".profile", path), (".zprofile", path), (".bash_profile", path), (".zshrc", "")]);
        assert_eq!(run("/bin/sh", None, &h), found(&h));
    }

    #[test]
    fn a_profile_that_hangs_leaves_no_process_behind() {
        let marker = format!("tomo-hang-{}", std::process::id());
        let path = "PATH=\"$BIN:$PATH\"; export PATH\n";
        let h = home("hang", &[(".profile", &format!("{path}{marker} 100\n"))]);
        std::os::unix::fs::symlink(Command::new("/bin/sh").args(["-c", "command -v sleep"]).output().map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string()).unwrap(), h.join("bin").join(&marker)).unwrap();
        std::fs::create_dir_all(h.join(".local/bin")).unwrap();
        std::fs::rename(h.join("bin/tomo"), h.join(".local/bin/tomo")).unwrap();
        assert_eq!(run("/bin/sh", Some("/bin/sh"), &h), format!("tomo at {}", h.join(".local/bin/tomo").display()));
        let left = Command::new("pgrep").args(["-f", &marker]).output().unwrap();
        assert!(left.stdout.is_empty(), "left: {}", String::from_utf8_lossy(&left.stdout));
    }

    #[test]
    fn a_missing_shell_falls_back_to_the_install_folder() {
        let h = home("fallback", &[]);
        std::fs::create_dir_all(h.join(".local/bin")).unwrap();
        std::fs::rename(h.join("bin/tomo"), h.join(".local/bin/tomo")).unwrap();
        assert_eq!(run("/bin/sh", Some("/no/such/shell"), &h), format!("tomo at {}", h.join(".local/bin/tomo").display()));
    }
}
