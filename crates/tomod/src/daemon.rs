use crate::activity;
use crate::agents;
use crate::config::{self, Paths};
use crate::desktop;
use crate::events;
use crate::features::{editor, reopen};
use crate::git;
use crate::layout;
use crate::procs::{self, ProcMonitor, ProcRow};
use crate::providers;
use crate::pty::{PtySession, Scrollback, Spawn};
use crate::store::{MetaRow, PaneRow, Store, TabRow};
use crate::subagents::{self, SubagentEvent};
use anyhow::{anyhow, Result};
use base64::Engine;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};
use tokio::sync::mpsc;
use tomo_proto::*;

pub const VERSION: &str = env!("CARGO_PKG_VERSION");
const B64: base64::engine::GeneralPurpose = base64::engine::general_purpose::STANDARD;
/// A paint for a client that still shows an older screen of the pane starts on a clean terminal, so the old screen
/// and history do not show twice.
pub const CLEAR_BEFORE_REPAINT: &[u8] = b"\x1bc";

/// What goes to a client: a JSON line, or the output of a pane for a line that takes binary frames.
#[derive(Debug)]
pub enum Out {
    Line(String),
    Pane(Arc<crate::wire::PaneBytes>),
    /// From the hello: pane output goes as binary frames from now on.
    Packing(crate::wire::Packing),
}

impl Out {
    #[cfg(test)]
    pub fn into_line(self) -> Option<String> {
        match self {
            Out::Line(line) => Some(line),
            _ => None,
        }
    }
}

pub struct Client {
    pub tx: mpsc::UnboundedSender<Out>,
    pub subscribed: bool,
    pub hidden: bool,
    pub attached: HashSet<Id>,
    /// Who called, from the hello, and the pane a CLI runs in.
    pub source: Source,
    pub pane: Option<Id>,
    pub peer_host: Option<String>,
    /// Set when the hello of a peer agreed on binary pane frames.
    pub packing: Option<crate::wire::Packing>,
}

/// A peer is the daemon of another machine, on its line to this one (`machines.rs`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Source {
    App,
    Cli,
    Peer,
    Unknown,
}

impl Source {
    pub fn name(self) -> &'static str {
        match self {
            Source::App => "app",
            Source::Cli => "cli",
            Source::Peer => "peer",
            Source::Unknown => "unknown",
        }
    }
}

impl Client {
    pub fn new(tx: mpsc::UnboundedSender<Out>) -> Self {
        Self { tx, subscribed: false, hidden: false, attached: HashSet::new(), source: Source::Unknown, pane: None, peer_host: None, packing: None }
    }

    pub fn send(&self, line: String) {
        let _ = self.tx.send(Out::Line(line));
    }

    pub fn is_peer(&self) -> bool {
        self.source == Source::Peer
    }
}

pub type WorktreeNamer = fn(&Store, &WorktreeCreate) -> Result<Option<String>, RpcError>;
pub type WorktreeCreatedHook = fn(&mut Inner, &CreatedWorktree) -> Result<(), RpcError>;
pub type WorktreeReboundHook = fn(&Store, &str, &str) -> Result<()>;

pub(crate) struct PaneSpec<'a> {
    pub command: Option<&'a [String]>,
    pub title: Option<String>,
    pub agent_kind: Option<AgentKind>,
    pub session_ref: Option<String>,
    pub pending_line: Option<String>,
    pub origin: PaneOrigin,
}

impl Default for PaneSpec<'_> {
    fn default() -> Self {
        Self { command: None, title: None, agent_kind: None, session_ref: None, pending_line: None, origin: PaneOrigin::Live }
    }
}

pub(crate) struct SpawnSpec<'a> {
    pub tab_id: Option<&'a str>,
    pub split_from: Option<&'a str>,
    pub direction: SplitDirection,
    pub command: Option<&'a [String]>,
    pub title: Option<String>,
    pub agent: Option<(AgentKind, Option<String>, String)>,
}

impl Default for SpawnSpec<'_> {
    fn default() -> Self {
        Self { tab_id: None, split_from: None, direction: SplitDirection::Horizontal, command: None, title: None, agent: None }
    }
}

#[derive(Debug, Clone)]
pub struct WorktreeState {
    pub id: Id,
    pub repo_id: Id,
    pub path: PathBuf,
    pub branch: Option<String>,
    pub head: String,
    pub detached: bool,
    pub is_main: bool,
    pub exists: bool,
    pub gitdir: Option<String>,
    pub git: Option<GitSummary>,
    pub metadata: WorktreeMetadata,
    pub last_active_ms: Option<u64>,
    pub first_seen_ms: Option<u64>,
    pub archived_at_ms: Option<u64>,
    pub infra_name: String,
}

pub struct PaneState {
    pub row: PaneRow,
    pub pty: Option<Arc<PtySession>>,
    pub origin: PaneOrigin,
    pub exit_code: Option<i32>,
    pub process_title: Option<String>,
    pub process_cmd: Option<String>,
    pub pending_line: Option<String>,
    pub last_output_ms: u64,
    pub scrollback: Scrollback,
    pub screen: Option<Box<dyn crate::vt::Screen>>,
    /// Set when Tomo itself ends the pane's process, so the exit is a stop and not a crash.
    pub stop_intent: bool,
    /// Set by the code that spawned the pane. Memory only: a restore starts without it.
    pub source: Option<PaneSource>,
    /// The exit code of a pane-mode hook command, read from the marker that its script prints.
    pub hook_exit: Option<i32>,
    /// Counts the size changes, so a repaint nudge does not undo a resize that came while it waited.
    pub size_gen: u64,
    /// A repaint nudge left the terminal one row off its size, and the next resize must set it even when it is equal.
    pub repaint_pending: bool,
    pub sleep: crate::sleep::PaneSleep,
}

const DIAGNOSTICS_KEPT: usize = 200;
/// Between the two halves of a repaint nudge. tmux waits 10 ms and shpool 50 ms; a shorter pause can reach the program
/// after both changes, as no change at all.
const REPAINT_PAUSE: std::time::Duration = std::time::Duration::from_millis(50);

pub struct Inner {
    pub store: Store,
    pub config: Config,
    pub repos: Vec<Repo>,
    pub worktrees: HashMap<Id, WorktreeState>,
    pub tabs: HashMap<Id, TabRow>,
    pub panes: HashMap<Id, PaneState>,
    pub agents: HashMap<Id, AgentPresence>,
    pub clients: HashMap<u64, Client>,
    pub seq: u64,
    pub procs: ProcMonitor,
    pub proc_rows: Vec<ProcRow>,
    pub proc_rows_at_ms: u64,
    pub resources: Vec<WorktreeResources>,
    pub archiving: HashSet<Id>,
    pub hook_queue: Vec<HookEvent>,
    pub discovered_once: bool,
    pub last_full_poll_ms: u64,
    pub closed_tabs: Vec<reopen::ClosedTab>,
    pub diagnostics: std::collections::VecDeque<Diagnostic>,
    /// The current problem per `source:subject`, so a repeated poll records a diagnostic only on a change.
    pub problems: HashMap<String, String>,
    /// The CPU fallback of each agent pane. See `monitor::fallback`.
    pub busy: HashMap<Id, crate::monitor::Busy>,
    /// The idle clock of each agent pane that may sleep. See `sleep::advance`.
    pub sleep_clocks: HashMap<Id, crate::sleep::Clock>,
    /// When `sync` last synced the main worktree of each repository.
    pub main_synced_ms: HashMap<Id, u64>,
    /// The tab ids of each worktree, the most recently active first.
    // ponytail: kept in memory only, so a daemon restart forgets it and a close falls back to the first tab.
    pub recent_tabs: HashMap<Id, Vec<Id>>,
    /// The plain names that the last `WorktreesChanged` carried. See `emit_plain_names`.
    pub plain_names: Vec<(Id, String)>,
    /// The repositories that `sync` works on now.
    pub main_syncing: HashSet<Id>,
    pub remotes: std::collections::BTreeMap<String, crate::machines::Remote>,
    pub machine_generation: u64,
    pub ports: crate::ports::Ports,
    /// The in-memory state of the addons of this daemon, under the same lock as Core state. Core never looks inside; the composition root fills it.
    pub addons: Box<dyn std::any::Any + Send>,
}

impl Inner {
    /// A subscribed client shows a window: the polls that feed what a person sees run at their full rate.
    pub fn watched(&self) -> bool {
        self.clients.values().any(|c| c.subscribed && !c.hidden)
    }
}

/// Plain function lists that addons join at fixed points of Core operations. The composition root builds it once at startup.
pub struct Seams {
    /// Names the directory of a worktree created without a path, before `git worktree add`. An error refuses the create.
    pub worktree_namer: Option<WorktreeNamer>,
    /// Runs under the state lock after `git worktree add` and discovery, before `worktree_create` returns.
    pub worktree_created: Vec<WorktreeCreatedHook>,
    /// Runs under the state lock when a worktree gets a new id: a move on disk, or a restore at a new path.
    pub worktree_rebound: Vec<WorktreeReboundHook>,
    /// A file in the root of each worktree that an addon reads. Core calls `reload` with no lock held, after each discovery and after the watcher sees that file change.
    pub worktree_files: Vec<WorktreeFile>,
    /// Runs under the state lock when a pane process exits, after `pane_exited` goes out and before Core updates the agent or removes a pane that exited with 0.
    pub pane_exited: Vec<fn(&mut Inner, &PaneExit)>,
    /// Runs with no lock held after each process poll of the monitor, before the queued hooks go out.
    pub process_polled: Vec<fn(&Arc<Daemon>)>,
    /// Hook events that addons fire, beside Core's `HOOK_EVENTS`. A hook in config.toml may name any of them.
    pub hook_events: Vec<&'static str>,
    /// Keeps the addon part of another machine's state, from an event that Core does not know. `Relay::Drop` drops
    /// the event: it is about that machine as a whole, not about one of its spaces. See `remote.rs`.
    pub mirror_event: Option<fn(&mut Value, &Event) -> crate::remote::Relay>,
}

#[derive(Clone, Copy)]
pub struct WorktreeFile {
    pub name: &'static str,
    pub reload: fn(&Arc<Daemon>),
}

pub struct PaneExit {
    pub pane_id: Id,
    pub worktree_id: Id,
    pub source: Option<PaneSource>,
    pub exit_code: Option<i32>,
    /// True when Tomo itself ended the process, so the exit is not a crash.
    pub stop_intent: bool,
}

pub struct CreatedWorktree {
    pub id: Id,
    pub repo_id: Id,
    /// What `worktree_namer` returned. `None` when the client gave a path or no namer exists.
    pub name: Option<String>,
}

pub struct Daemon {
    pub paths: Paths,
    pub session_id: Id,
    pub machine_id: Id,
    pub started_at_ms: u64,
    pub tomo_bin: PathBuf,
    pub inner: Mutex<Inner>,
    pub stop: tokio::sync::Notify,
    /// Set by `daemon_stop_kill_panes`: the stop ends every pane instead of leaving it in its holder.
    pub kill_panes_on_stop: std::sync::atomic::AtomicBool,
    pub refresh: tokio::sync::Notify,
    pub repos_changed: tokio::sync::Notify,
    /// Wakes the editor file watcher when an editor pane opens.
    pub editors_changed: tokio::sync::Notify,
    pub rt: tokio::runtime::Handle,
    pub seams: Seams,
    pub search: crate::features::search::Index,
    /// The parses of `session_scan`. It has its own lock, so a scan never holds the Core lock.
    pub session_scan: Mutex<crate::providers::ScanCache>,
}

pub fn err(code: ErrorCode, msg: impl Into<String>) -> RpcError {
    RpcError { code, message: msg.into() }
}

pub fn internal(e: anyhow::Error) -> RpcError {
    err(ErrorCode::Internal, e.to_string())
}

/// The diagnostic for a problem that goes from `before` to `after`. `None` means no problem.
pub fn problem_change(subject: &str, before: Option<&str>, after: Option<&str>) -> Option<(DiagnosticLevel, String)> {
    match (before, after) {
        (b, a) if b == a => None,
        (_, Some(p)) => Some((DiagnosticLevel::Warning, format!("{subject}: {p}"))),
        (Some(_), None) => Some((DiagnosticLevel::Info, format!("{subject}: ok again"))),
        (None, None) => None,
    }
}

/// The tty must stay silent for this long before Tomo types the queued line.
const PENDING_QUIET_MS: u64 = 300;
/// A pane that wrote nothing at all gets the line here, because a shell profile can be silent.
const PENDING_SILENT_MS: u64 = 5_000;
/// A tty that never goes quiet keeps the line until here. Then the line goes and a diagnostic stays.
const PENDING_BUSY_MS: u64 = 30_000;

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Pending {
    Wait,
    Type,
    Drop,
}

/// Decides what to do with the queued command line of a pane. Output that
/// still flows means a program reads the tty, and the line would land in that
/// program instead of the shell, so Tomo waits. A slow profile keeps the line
/// until it goes quiet.
pub(crate) fn pending_action(last_output_ms: u64, now: u64, started: u64) -> Pending {
    let elapsed = now.saturating_sub(started);
    if last_output_ms == 0 {
        return if elapsed >= PENDING_SILENT_MS { Pending::Type } else { Pending::Wait };
    }
    if now.saturating_sub(last_output_ms) >= PENDING_QUIET_MS {
        return Pending::Type;
    }
    if elapsed >= PENDING_BUSY_MS {
        Pending::Drop
    } else {
        Pending::Wait
    }
}

pub(crate) fn new_id() -> Id {
    uuid::Uuid::new_v4().simple().to_string()[..12].to_string()
}

pub fn path_id(path: &Path) -> Id {
    uuid::Uuid::new_v5(&uuid::Uuid::NAMESPACE_URL, path.to_string_lossy().as_bytes()).simple().to_string()[..12].to_string()
}

pub(crate) fn canonical(path: &Path) -> PathBuf {
    std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf())
}

fn locate_tomo_bin() -> PathBuf {
    if let Ok(p) = std::env::var("TOMO_BIN") {
        return PathBuf::from(p);
    }
    if let Ok(exe) = std::env::current_exe() {
        let sibling = exe.with_file_name("tomo");
        if sibling.exists() {
            return sibling;
        }
    }
    std::env::var("PATH")
        .ok()
        .and_then(|path| std::env::split_paths(&path).map(|d| d.join("tomo")).find(|p| p.exists()))
        .unwrap_or_else(|| PathBuf::from("tomo"))
}

pub fn ok<T: serde::Serialize>(v: T) -> Result<Value, RpcError> {
    serde_json::to_value(v).map_err(|e| err(ErrorCode::Internal, e.to_string()))
}

impl Daemon {
    pub fn new(paths: Paths, seams: Seams, addons: Box<dyn std::any::Any + Send>) -> Result<Arc<Self>> {
        paths.ensure()?;
        let store = Store::open(&paths.db)?;
        let config = config::load(&paths.config)?;
        let daemon = Arc::new(Daemon {
            session_id: new_id(),
            machine_id: crate::machines::machine_id(&paths.data_dir)?,
            started_at_ms: now_ms(),
            tomo_bin: locate_tomo_bin(),
            inner: Mutex::new(Inner {
                store,
                config,
                repos: Vec::new(),
                worktrees: HashMap::new(),
                tabs: HashMap::new(),
                panes: HashMap::new(),
                agents: HashMap::new(),
                clients: HashMap::new(),
                seq: 0,
                procs: ProcMonitor::new(),
                proc_rows: Vec::new(),
                proc_rows_at_ms: 0,
                resources: Vec::new(),
                archiving: HashSet::new(),
                hook_queue: Vec::new(),
                discovered_once: false,
                last_full_poll_ms: 0,
                closed_tabs: Vec::new(),
                diagnostics: std::collections::VecDeque::new(),
                problems: HashMap::new(),
                busy: HashMap::new(),
                sleep_clocks: HashMap::new(),
                main_synced_ms: HashMap::new(),
                recent_tabs: HashMap::new(),
                plain_names: Vec::new(),
                main_syncing: HashSet::new(),
                remotes: Default::default(),
                ports: Default::default(),
                machine_generation: 0,
                addons,
            }),
            stop: tokio::sync::Notify::new(),
            kill_panes_on_stop: std::sync::atomic::AtomicBool::new(false),
            refresh: tokio::sync::Notify::new(),
            repos_changed: tokio::sync::Notify::new(),
            editors_changed: tokio::sync::Notify::new(),
            rt: tokio::runtime::Handle::current(),
            seams,
            paths,
            search: Default::default(),
            session_scan: Default::default(),
        });
        providers::write_launch_files(&daemon.paths.integrations_dir, &daemon.tomo_bin)?;
        Ok(daemon)
    }

    pub fn lock(&self) -> MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(|p| p.into_inner())
    }

    // ---------------------------------------------------------------- events

    pub fn emit(inner: &mut Inner, event: Event) {
        if let Event::AgentChanged { agent } = &event {
            if let Err(e) = inner.store.pane_agent_save(agent) {
                tracing::warn!("save agent of pane {}: {e}", agent.pane_id);
            }
        }
        if let Event::WorktreesChanged { .. } = &event {
            inner.plain_names = Self::plain_names(inner);
        }
        inner.seq += 1;
        let merged = crate::machines::merged(inner, &event).map(|event| Frame::Event { seq: inner.seq, event });
        let frame = Frame::Event { seq: inner.seq, event };
        let Ok(text) = serde_json::to_string(&frame) else { return };
        let merged = merged.and_then(|f| serde_json::to_string(&f).ok()).unwrap_or_else(|| text.clone());
        for client in inner.clients.values().filter(|c| c.subscribed) {
            client.send(if client.is_peer() { text.clone() } else { merged.clone() });
        }
    }

    /// Records what Tomo itself did or noticed and pushes it to clients. Work events go to `record`.
    pub fn diagnostic(inner: &mut Inner, level: DiagnosticLevel, source: &str, message: impl Into<String>) {
        let at_ms = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0);
        let diagnostic = Diagnostic { at_ms, level, source: source.to_string(), message: message.into() };
        if inner.diagnostics.len() >= DIAGNOSTICS_KEPT {
            inner.diagnostics.pop_front();
        }
        inner.diagnostics.push_back(diagnostic.clone());
        Self::emit(inner, Event::Diagnostic { diagnostic });
    }

    /// Records a diagnostic only when a subsystem problem appears, changes, or clears.
    /// Returns true when a new or different problem appeared.
    pub fn diagnostic_on_change(inner: &mut Inner, source: &str, subject: &str, problem: Option<String>) -> bool {
        let key = format!("{source}:{subject}");
        let change = problem_change(subject, inner.problems.get(&key).map(String::as_str), problem.as_deref());
        match problem {
            Some(p) => inner.problems.insert(key, p),
            None => inner.problems.remove(&key),
        };
        let Some((level, message)) = change else { return false };
        Self::diagnostic(inner, level, source, message);
        level == DiagnosticLevel::Warning
    }

    pub(crate) fn emit_tabs(inner: &mut Inner, worktree_id: &str) {
        for t in inner.tabs.values().filter(|t| t.worktree_id == worktree_id && !layout::is_valid(&t.layout)) {
            tracing::warn!("tab {} has an invalid layout: {:?}", t.id, t.layout);
        }
        let tabs = Self::tabs_of(inner, worktree_id);
        Self::remember_active_tab(inner, worktree_id, &tabs);
        Self::emit(inner, Event::TabsChanged { worktree_id: worktree_id.to_string(), tabs });
        Self::emit_plain_names(inner);
    }

    /// Sends the spaces again when a plain name differs from the last one sent: a cd, a close or a move of tabs
    /// can change which terminal comes first.
    pub(crate) fn emit_plain_names(inner: &mut Inner) {
        if Self::plain_names(inner) != inner.plain_names {
            let worktrees = Self::worktree_views(inner);
            Self::emit(inner, Event::WorktreesChanged { worktrees });
        }
    }

    fn remember_active_tab(inner: &mut Inner, worktree_id: &str, tabs: &[Tab]) {
        let recent = inner.recent_tabs.remove(worktree_id).unwrap_or_default();
        inner.recent_tabs.insert(worktree_id.to_string(), recent_tabs_after(&recent, tabs));
    }

    fn activate_recent_tab(inner: &mut Inner, worktree_id: &str) {
        let tabs: Vec<TabRow> = inner.tabs.values().filter(|t| t.worktree_id == worktree_id).cloned().collect();
        let history = inner.recent_tabs.get(worktree_id).cloned().unwrap_or_default();
        if let Some(next) = next_active_tab(&history, &tabs).and_then(|id| inner.tabs.get_mut(&id)) {
            next.is_active = true;
            let next = next.clone();
            let _ = inner.store.tab_upsert(&next);
        }
    }

    pub(crate) fn emit_pane(inner: &mut Inner, pane_id: &str) {
        if let Some(pane) = Self::pane_view(inner, pane_id) {
            Self::emit(inner, Event::PaneChanged { pane });
        }
    }

    // ----------------------------------------------------------------- views

    pub fn repo_views(inner: &Inner) -> Vec<Repo> {
        inner
            .repos
            .iter()
            .map(|r| Repo {
                worktree_parent: Some(config::worktree_parent(inner.config.worktree_parent_dir.as_deref(), &r.path)),
                branch_prefix: Some(inner.config.branch_prefix.clone()),
                ..r.clone()
            })
            .collect()
    }

    /// The names of the loose spaces with no name of their own, which follow their first terminal.
    pub fn plain_names(inner: &Inner) -> Vec<(Id, String)> {
        let home = dirs::home_dir();
        let panes: Vec<&PaneRow> = inner.panes.values().map(|p| &p.row).collect();
        inner
            .worktrees
            .values()
            .filter(|w| crate::spaces::is_loose(&w.repo_id) && Self::own_name(w).is_none())
            .map(|w| (w.id.clone(), Self::plain_name(inner, w, &panes, home.as_deref())))
            .collect::<std::collections::BTreeMap<_, _>>()
            .into_iter()
            .collect()
    }

    fn own_name(w: &WorktreeState) -> Option<String> {
        w.metadata.display_name.clone().filter(|n| !n.trim().is_empty())
    }

    fn plain_name(inner: &Inner, w: &WorktreeState, panes: &[&PaneRow], home: Option<&std::path::Path>) -> String {
        let first = crate::spaces::first_terminal(&w.id, inner.tabs.values(), panes);
        crate::spaces::plain_name(first.map(|p| p.cwd.as_path()), &w.path, home)
    }

    pub fn worktree_view(inner: &Inner, w: &WorktreeState) -> Worktree {
        let name = Self::own_name(w).unwrap_or_else(|| {
            if crate::spaces::is_loose(&w.repo_id) {
                let panes: Vec<&PaneRow> = inner.panes.values().map(|p| &p.row).collect();
                Self::plain_name(inner, w, &panes, dirs::home_dir().as_deref())
            } else {
                w.path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| w.path.to_string_lossy().into_owned())
            }
        });
        let tab_count = inner.tabs.values().filter(|t| t.worktree_id == w.id).count();
        let pane_count = inner.panes.values().filter(|p| p.row.worktree_id == w.id).count();
        Worktree {
            id: w.id.clone(),
            repo_id: w.repo_id.clone(),
            kind: if crate::spaces::is_loose(&w.repo_id) { SpaceKind::Loose } else { SpaceKind::Worktree },
            path: w.path.clone(),
            name,
            branch: w.branch.clone(),
            head: w.head.clone(),
            detached: w.detached,
            is_main: w.is_main,
            exists: w.exists,
            git: w.git.clone(),
            metadata: w.metadata.clone(),
            last_active_ms: w.last_active_ms,
            first_seen_ms: w.first_seen_ms,
            archived_at_ms: w.archived_at_ms,
            archiving: inner.archiving.contains(&w.id),
            tab_count,
            pane_count,
        }
    }

    pub fn worktree_views(inner: &Inner) -> Vec<Worktree> {
        let mut list: Vec<Worktree> = inner.worktrees.values().map(|w| Self::worktree_view(inner, w)).collect();
        list.sort_by(|a, b| (&a.repo_id, !a.is_main, &a.path).cmp(&(&b.repo_id, !b.is_main, &b.path)));
        list
    }

    pub fn tab_view(_inner: &Inner, t: &TabRow) -> Tab {
        Tab {
            id: t.id.clone(),
            worktree_id: t.worktree_id.clone(),
            title: t.title.clone(),
            position: t.position,
            layout: t.layout.clone(),
            active_pane_id: t.active_pane_id.clone(),
            is_active: t.is_active,
            pinned: t.pinned,
        }
    }

    pub fn tabs_of(inner: &Inner, worktree_id: &str) -> Vec<Tab> {
        let mut tabs: Vec<Tab> = inner.tabs.values().filter(|t| t.worktree_id == worktree_id).map(|t| Self::tab_view(inner, t)).collect();
        tabs.sort_by_key(|t| t.position);
        tabs
    }

    pub fn all_tabs(inner: &Inner) -> Vec<Tab> {
        let mut tabs: Vec<Tab> = inner.tabs.values().map(|t| Self::tab_view(inner, t)).collect();
        tabs.sort_by(|a, b| (&a.worktree_id, a.position).cmp(&(&b.worktree_id, b.position)));
        tabs
    }

    pub fn pane_view(inner: &Inner, pane_id: &str) -> Option<Pane> {
        let p = inner.panes.get(pane_id)?;
        let agent = inner.agents.get(pane_id).cloned();
        let title = p
            .row
            .user_title
            .clone()
            .or_else(|| agent.as_ref().map(|a| a.kind.label().to_string()))
            .or_else(|| p.process_title.clone())
            .or_else(|| p.row.editor.as_ref().map(|e| e.path.rsplit('/').next().unwrap_or(&e.path).to_string()))
            .unwrap_or_else(|| Path::new(&inner.config.shell).file_name().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default());
        Some(Pane {
            id: p.row.id.clone(),
            tab_id: p.row.tab_id.clone(),
            worktree_id: p.row.worktree_id.clone(),
            title,
            user_title: p.row.user_title.clone(),
            cwd: p.row.cwd.clone(),
            cols: p.row.cols,
            rows: p.row.rows,
            pid: p.pty.as_ref().map(|x| x.pid),
            live: !p.row.kind.has_pty() || (p.pty.is_some() && p.exit_code.is_none()),
            origin: p.origin,
            exit_code: p.exit_code,
            agent,
            created_at_ms: p.row.created_at_ms,
            source: p.source.clone(),
            process_cmd: p.process_cmd.clone(),
            kind: p.row.kind,
            editor: p.row.editor.clone(),
            hook_exit_code: p.hook_exit,
            keep_awake: p.row.keep_awake,
        })
    }

    fn pane_of(inner: &Inner, pane_id: &str) -> Result<Pane, RpcError> {
        Self::pane_view(inner, pane_id).ok_or_else(|| err(ErrorCode::Internal, "the pane vanished as it was made"))
    }

    fn pane_result(inner: &Inner, pane_id: &str, tab_id: &str) -> Result<PaneResult, RpcError> {
        Ok(PaneResult { pane: Self::pane_of(inner, pane_id)?, tab: Self::tab_view(inner, &inner.tabs[tab_id]) })
    }

    pub fn pane_views(inner: &Inner, worktree_id: Option<&str>) -> Vec<Pane> {
        let mut panes: Vec<Pane> =
            inner.panes.keys().filter_map(|id| Self::pane_view(inner, id)).filter(|p| worktree_id.is_none_or(|w| p.worktree_id == w)).collect();
        panes.sort_by_key(|p| p.created_at_ms);
        panes
    }

    pub fn status(&self, inner: &Inner) -> Status {
        Status {
            protocol: PROTOCOL_VERSION,
            version: VERSION.to_string(),
            daemon_pid: std::process::id(),
            session_id: self.session_id.clone(),
            started_at_ms: self.started_at_ms,
            socket_path: self.paths.socket.clone(),
            data_dir: self.paths.data_dir.clone(),
            repos: inner.repos.len(),
            worktrees: inner.worktrees.len(),
            panes: inner.panes.len(),
            live_panes: inner.panes.values().filter(|p| p.pty.is_some() && p.exit_code.is_none()).count(),
            agents: inner.agents.len(),
            clients: inner.clients.len(),
            integrations: providers::installed(),
            home: dirs::home_dir(),
        }
    }

    // ------------------------------------------------------------- discovery

    pub async fn discover(self: &Arc<Self>, summaries: Summaries) -> Result<()> {
        let rows = self.lock().store.repos()?;
        let probes: Vec<_> = rows
            .into_iter()
            .map(|r| {
                tokio::spawn(async move {
                    let repo = repo_view(r.id, r.path).await;
                    let probe = match repo.exists {
                        true => Some(tokio::join!(git::list_worktrees(&repo.path), git::common_dir(&repo.path))),
                        false => None,
                    };
                    (repo, probe)
                })
            })
            .collect();
        let mut repos: Vec<Repo> = Vec::with_capacity(probes.len());
        let mut found: Vec<(Repo, Vec<git::WorktreeEntry>, PathBuf)> = Vec::new();
        for probe in probes {
            let (repo, probe) = probe.await?;
            match probe {
                Some((Ok(entries), Ok(common))) => found.push((repo.clone(), entries, common)),
                Some((Err(e), _)) | Some((_, Err(e))) => tracing::warn!("discover {}: {e}", repo.path.display()),
                None => {}
            }
            repos.push(repo);
        }
        let summaries = match summaries {
            Summaries::All => futures_summaries(&found).await,
            Summaries::Cached => HashMap::new(),
        };
        let mut inner = self.lock();
        let repos_changed = inner.repos.iter().map(|r| &r.path).ne(repos.iter().map(|r| &r.path));
        inner.repos = repos;
        if repos_changed {
            self.repos_changed.notify_one();
        }
        let meta_rows = inner.store.meta_all()?;
        let mut next: HashMap<Id, WorktreeState> = HashMap::new();
        let listed: HashSet<PathBuf> = found.iter().flat_map(|(_, entries, _)| entries.iter().map(|e| canonical(&e.path))).collect();
        for (repo, entries, common) in &found {
            let main_path = common.parent().map(Path::to_path_buf).unwrap_or_else(|| repo.path.clone());
            for entry in entries.iter().filter(|e| !e.bare) {
                let path = canonical(&entry.path);
                let id = path_id(&path);
                let gitdir = git::gitdir_name(&path);
                let existing = meta_rows.iter().find(|m| m.id == id).cloned().or_else(|| {
                    // A worktree moved when Git no longer lists its old path. The old path can exist again: a process
                    // that kept its absolute cwd, such as an agent that ran `git worktree move`, writes there.
                    let moved = meta_rows.iter().find(|m| m.repo_id == repo.id && m.gitdir.is_some() && m.gitdir == gitdir && !listed.contains(&m.path))?;
                    self.rebind(&mut inner, &moved.id, &id, &path).ok()?;
                    Some(MetaRow { id: id.clone(), path: path.clone(), ..moved.clone() })
                });
                let strays: Vec<&MetaRow> = meta_rows.iter().filter(|m| m.id != id && m.path == path && !crate::spaces::is_loose(&m.repo_id)).collect();
                for stray in &strays {
                    if let Err(e) = self.rebind(&mut inner, &stray.id, &id, &path) {
                        tracing::warn!("rebind {} to {id}: {e}", stray.id);
                    }
                }
                let existing = if strays.is_empty() { existing } else { inner.store.meta_one(&id)?.or(existing) };
                let previous = inner.worktrees.get(&id);
                // A listed worktree is restored only when its path exists again. A list that a discovery read
                // before an archive removed the worktree still names it, and must not clear the archive mark.
                let still_archived = existing.as_ref().filter(|_| !path.exists()).and_then(|m| m.archived_at_ms.map(|at| (at, m.archived_branch.clone())));
                let row = MetaRow {
                    id: id.clone(),
                    repo_id: repo.id.clone(),
                    path: path.clone(),
                    gitdir: gitdir.clone(),
                    metadata: existing.as_ref().map(|m| m.metadata.clone()).unwrap_or_default(),
                    last_active_ms: existing.as_ref().and_then(|m| m.last_active_ms),
                    first_seen_ms: existing.as_ref().and_then(|m| m.first_seen_ms).or(Some(now_ms())),
                    archived_at_ms: still_archived.as_ref().map(|(at, _)| *at),
                    archived_branch: still_archived.and_then(|(_, branch)| branch),
                    infra_name: Some(crate::identity::infra_name(
                        existing.as_ref().and_then(|m| m.infra_name.as_deref()),
                        existing
                            .as_ref()
                            .and_then(|m| m.metadata.display_name.as_deref())
                            .unwrap_or_else(|| path.file_name().and_then(|n| n.to_str()).unwrap_or("wt")),
                        &id,
                    )),
                };
                let needs_write = existing.as_ref().is_none_or(|m| {
                    m.path != path
                        || m.gitdir != gitdir
                        || m.repo_id != repo.id
                        || m.first_seen_ms.is_none()
                        || m.archived_at_ms != row.archived_at_ms
                        || m.infra_name.is_none()
                });
                if needs_write {
                    inner.store.meta_upsert(&row)?;
                }
                next.insert(
                    id.clone(),
                    WorktreeState {
                        id: id.clone(),
                        repo_id: repo.id.clone(),
                        path: path.clone(),
                        branch: entry.branch.clone(),
                        head: entry.head.clone(),
                        detached: entry.detached,
                        is_main: canonical(&main_path) == path,
                        exists: path.exists() && !entry.prunable,
                        gitdir,
                        git: summaries.get(&path).cloned().or_else(|| previous.and_then(|p| p.git.clone())),
                        metadata: row.metadata,
                        last_active_ms: row.last_active_ms,
                        first_seen_ms: row.first_seen_ms,
                        archived_at_ms: row.archived_at_ms,
                        infra_name: row.infra_name.clone().unwrap_or_default(),
                    },
                );
            }
        }
        for m in meta_rows.iter().filter(|m| crate::spaces::is_loose(&m.repo_id)) {
            next.insert(
                m.id.clone(),
                WorktreeState {
                    id: m.id.clone(),
                    repo_id: m.repo_id.clone(),
                    path: m.path.clone(),
                    branch: None,
                    head: String::new(),
                    detached: false,
                    is_main: false,
                    exists: m.path.is_dir(),
                    gitdir: None,
                    git: inner.worktrees.get(&m.id).and_then(|w| w.git.clone()),
                    metadata: m.metadata.clone(),
                    last_active_ms: m.last_active_ms,
                    first_seen_ms: m.first_seen_ms,
                    archived_at_ms: None,
                    infra_name: m.infra_name.clone().unwrap_or_default(),
                },
            );
        }
        let runtime_ids: HashSet<Id> = inner.tabs.values().map(|t| t.worktree_id.clone()).collect();
        let orphans: Vec<MetaRow> = meta_rows
            .iter()
            .filter(|m| !next.contains_key(&m.id) && (runtime_ids.contains(&m.id) || (m.archived_at_ms.is_some() && !m.path.exists())))
            .cloned()
            .collect();
        for m in orphans.iter() {
            next.insert(
                m.id.clone(),
                WorktreeState {
                    id: m.id.clone(),
                    repo_id: m.repo_id.clone(),
                    path: m.path.clone(),
                    branch: m.archived_branch.clone(),
                    head: String::new(),
                    detached: false,
                    is_main: false,
                    exists: false,
                    gitdir: m.gitdir.clone(),
                    git: None,
                    metadata: m.metadata.clone(),
                    last_active_ms: m.last_active_ms,
                    first_seen_ms: m.first_seen_ms,
                    archived_at_ms: m.archived_at_ms,
                    infra_name: m.infra_name.clone().unwrap_or_default(),
                },
            );
        }
        let fresh: Vec<Id> = if inner.discovered_once {
            next.values().filter(|w| !inner.worktrees.contains_key(&w.id) && !crate::spaces::is_loose(&w.repo_id)).map(|w| w.id.clone()).collect()
        } else {
            Vec::new()
        };
        inner.worktrees = next;
        inner.discovered_once = true;
        for id in fresh {
            let ev = events::envelope(&inner, "worktree.discovered", Some(&id));
            inner.hook_queue.push(ev);
        }
        let repos = Self::repo_views(&inner);
        Self::emit(&mut inner, Event::ReposChanged { repos });
        let worktrees = Self::worktree_views(&inner);
        Self::emit(&mut inner, Event::WorktreesChanged { worktrees });
        drop(inner);
        for file in &self.seams.worktree_files {
            (file.reload)(self);
        }
        self.flush_hooks();
        Ok(())
    }

    /// Types `text` into the live agent of a pane as one bracketed paste, then submits it. A sleeping agent wakes
    /// first and gets the text after its first hook event. Returns the agent and the pane for a hook.
    pub fn paste_to_agent(self: &Arc<Self>, inner: &mut Inner, pane_id: &str, text: &str) -> Result<(AgentPresence, HookPane), RpcError> {
        let pane = inner.panes.get(pane_id).ok_or_else(|| err(ErrorCode::NotFound, "pane not found"))?;
        let agent =
            inner.agents.get(pane_id).filter(|a| a.state != AgentState::Exited).cloned().ok_or_else(|| err(ErrorCode::BadRequest, "pane has no live agent"))?;
        if pane.pty.is_none() || pane.exit_code.is_some() {
            return Err(err(ErrorCode::BadRequest, "agent pane is not live"));
        }
        let hook_pane = HookPane { id: pane.row.id.clone(), tab_id: pane.row.tab_id.clone(), cwd: pane.row.cwd.clone() };
        crate::sleep::send_input(self, inner, pane_id, pasted(text).as_bytes())?;
        Ok((agent, hook_pane))
    }

    pub fn hook_pane(inner: &Inner, pane_id: &str) -> Option<HookPane> {
        inner.panes.get(pane_id).map(|p| HookPane { id: p.row.id.clone(), tab_id: p.row.tab_id.clone(), cwd: p.row.cwd.clone() })
    }

    /// Reads a new process table first, because the monitor snapshot can be 15 seconds old and not show the newest children.
    fn kill_descendants(inner: &mut Inner, pid: u32) {
        let rows = inner.procs.refresh(&[], false);
        procs::kill_descendants(&rows, pid);
    }

    fn set_stop_intent(inner: &mut Inner, pane_id: &str) {
        if let Some(p) = inner.panes.get_mut(pane_id) {
            p.stop_intent = true;
        }
    }

    pub(crate) fn focus_pane(inner: &mut Inner, pane_id: &str) {
        let Some((tab_id, worktree_id)) = inner.panes.get(pane_id).map(|p| (p.row.tab_id.clone(), p.row.worktree_id.clone())) else { return };
        let changed: Vec<TabRow> = inner
            .tabs
            .values_mut()
            .filter(|t| t.worktree_id == worktree_id)
            .filter_map(|t| {
                let active = t.id == tab_id;
                let next_pane = if active { Some(pane_id.to_string()) } else { t.active_pane_id.clone() };
                if t.is_active == active && t.active_pane_id == next_pane {
                    return None;
                }
                t.is_active = active;
                t.active_pane_id = next_pane;
                Some(t.clone())
            })
            .collect();
        for t in &changed {
            let _ = inner.store.tab_upsert(t);
        }
        if !changed.is_empty() {
            Self::emit_tabs(inner, &worktree_id);
        }
        Self::emit(inner, Event::FocusRequest { worktree_id, tab_id, pane_id: pane_id.to_string() });
    }

    /// Ends a pane as a stop, not a crash: kills its process tree, keeps its scrollback, and removes it. The caller emits the tabs.
    pub(crate) fn stop_pane(&self, inner: &mut Inner, pane_id: &str) {
        Self::set_stop_intent(inner, pane_id);
        if let Some(pid) = inner.panes.get(pane_id).and_then(|p| p.pty.as_ref()).map(|p| p.pid) {
            Self::kill_descendants(inner, pid);
        }
        self.persist_scrollback(inner, pane_id);
        Self::remove_pane(inner, pane_id);
    }

    /// Dispatches hook events queued while the state lock was held.
    pub fn flush_hooks(self: &Arc<Self>) {
        let queued: Vec<HookEvent> = std::mem::take(&mut self.lock().hook_queue);
        for ev in queued {
            self.dispatch(ev);
        }
    }

    fn rebind(&self, inner: &mut Inner, old: &str, new: &str, path: &Path) -> Result<()> {
        inner.store.rebind_worktree(old, new, path)?;
        Self::rebind_runtime(inner, old, new);
        for seam in &self.seams.worktree_rebound {
            if let Err(e) = seam(&inner.store, old, new) {
                tracing::warn!("rebind {old} to {new}: {e}");
            }
        }
        Ok(())
    }

    fn rebind_runtime(inner: &mut Inner, old: &str, new: &str) {
        for t in inner.tabs.values_mut().filter(|t| t.worktree_id == old) {
            t.worktree_id = new.to_string();
        }
        for p in inner.panes.values_mut().filter(|p| p.row.worktree_id == old) {
            p.row.worktree_id = new.to_string();
        }
        for a in inner.agents.values_mut().filter(|a| a.worktree_id == old) {
            a.worktree_id = new.to_string();
        }
    }

    pub async fn refresh_git(self: &Arc<Self>, worktree_id: &str) -> Option<GitSummary> {
        let path = self.lock().worktrees.get(worktree_id)?.path.clone();
        let summary = git::summary(&path).await.ok()?;
        let mut inner = self.lock();
        let w = inner.worktrees.get_mut(worktree_id)?;
        let changed = w.git.as_ref() != Some(&summary);
        w.git = Some(summary.clone());
        w.branch = summary.branch.clone().or(w.branch.clone());
        if changed {
            let worktrees = Self::worktree_views(&inner);
            Self::emit(&mut inner, Event::WorktreesChanged { worktrees });
        }
        Some(summary)
    }

    /// The worktree that holds `path`, the deepest one. A loose space counts only for its own folder, and a worktree
    /// at the same folder wins: a loose space at `~` must not claim everything under home.
    pub fn resolve_worktree(worktrees: &HashMap<Id, WorktreeState>, path: &Path) -> Option<Id> {
        let path = canonical(path);
        let checkout = worktrees.values().filter(|w| !crate::spaces::is_loose(&w.repo_id) && path.starts_with(&w.path)).max_by_key(|w| w.path.as_os_str().len());
        let loose = || worktrees.values().filter(|w| crate::spaces::is_loose(&w.repo_id) && w.path == path).min_by_key(|w| w.id.clone());
        checkout.or_else(loose).map(|w| w.id.clone())
    }

    /// Marks a space as worked in now: a new tab or pane, an agent that changed state, or a line the person sent.
    /// Opening a space or focusing a pane does not count, so a visit never moves a space in a list ordered by activity.
    pub(crate) fn touch(inner: &mut Inner, worktree_id: &str) {
        let now = now_ms();
        if let Some(w) = inner.worktrees.get_mut(worktree_id) {
            w.last_active_ms = Some(now);
        }
        let _ = inner.store.meta_touch(worktree_id, now);
    }

    // ----------------------------------------------------------- tabs/panes

    fn pane_env(&self, inner: &Inner, pane_id: &str, tab_id: &str, worktree_id: &str) -> Vec<(String, String)> {
        let worktree_path = inner.worktrees.get(worktree_id).map(|w| w.path.to_string_lossy().into_owned()).unwrap_or_default();
        let infra_name = inner.worktrees.get(worktree_id).map(|w| w.infra_name.clone()).unwrap_or_default();
        vec![
            ("TOMO_INFRA_NAME".into(), infra_name.clone()),
            // What Compose calls a project. Everything it makes is named after this, so two
            // worktrees of one repository do not share a container, a network or a volume.
            ("COMPOSE_PROJECT_NAME".into(), infra_name),
            ("TOMO_PANE_ID".into(), pane_id.into()),
            ("TOMO_TAB_ID".into(), tab_id.into()),
            ("TOMO_WORKTREE_ID".into(), worktree_id.into()),
            ("TOMO_WORKTREE_PATH".into(), worktree_path),
            ("TOMO_SESSION_ID".into(), self.session_id.clone()),
            ("TOMO_SOCKET".into(), self.paths.socket.to_string_lossy().into_owned()),
            ("TOMO_DATA_DIR".into(), self.paths.data_dir.to_string_lossy().into_owned()),
            ("TOMO_BIN".into(), self.tomo_bin.to_string_lossy().into_owned()),
            ("TERM".into(), "xterm-256color".into()),
            ("COLORTERM".into(), "truecolor".into()),
            ("TERM_PROGRAM".into(), "tomo".into()),
            ("PROMPT_EOL_MARK".into(), String::new()),
        ]
    }

    /// Variables that mark a process as nested inside another agent or Tomo pane.
    /// A shell started by Tomo must not inherit them from however tomod was launched.
    fn inherited_env_to_remove() -> Vec<String> {
        std::env::vars().map(|(k, _)| k).filter(|k| k.starts_with("TOMO_") || k.starts_with("ORCA_") || providers::marks_nested_agent(k)).collect()
    }

    fn start_pty(self: &Arc<Self>, inner: &mut Inner, pane_id: &str, command: Option<&[String]>) -> Result<()> {
        let pane = inner.panes.get(pane_id).ok_or_else(|| anyhow!("pane missing"))?;
        let row = pane.row.clone();
        if !row.kind.has_pty() {
            return Ok(());
        }
        let cwd = if row.cwd.is_dir() { row.cwd.clone() } else { dirs::home_dir().unwrap_or_else(|| PathBuf::from("/")) };
        let shell = inner.config.shell.clone();
        let (program, args): (String, Vec<String>) = match command {
            Some(argv) if !argv.is_empty() => (argv[0].clone(), argv[1..].to_vec()),
            _ => (shell, vec!["-l".to_string()]),
        };
        let env = self.pane_env(inner, pane_id, &row.tab_id, &row.worktree_id);
        let env_remove = Self::inherited_env_to_remove();
        let (sink, on_exit) = self.pty_sinks(pane_id);
        let (session, replay) = PtySession::spawn(
            Spawn { program: &program, args: &args, cwd: &cwd, env: &env, env_remove: &env_remove, cols: row.cols.max(2), rows: row.rows.max(2) },
            &crate::holder::socket_path(&self.paths.pty_dir, pane_id),
            sink,
            on_exit,
        )?;
        let pane = inner.panes.get_mut(pane_id).ok_or_else(|| anyhow!("pane missing"))?;
        Self::take_replay(pane, &replay);
        if let Some(screen) = pane.screen.as_mut() {
            screen.resize(row.cols.max(2), row.rows.max(2));
        }
        pane.pty = Some(Arc::new(session));
        pane.exit_code = None;
        if pane.pending_line.is_some() {
            self.type_pending_when_quiet(pane_id.to_string());
        }
        Ok(())
    }

    fn pty_sinks(self: &Arc<Self>, pane_id: &str) -> (crate::pty::OutputSink, crate::pty::ExitSink) {
        let out_daemon = Arc::downgrade(self);
        let out_pane = pane_id.to_string();
        let sink: crate::pty::OutputSink = Arc::new(move |bytes: &[u8]| {
            if let Some(d) = out_daemon.upgrade() {
                d.on_output(&out_pane, bytes);
            }
        });
        let exit_daemon = Arc::downgrade(self);
        let exit_pane = pane_id.to_string();
        let on_exit: crate::pty::ExitSink = Box::new(move |code| {
            if let Some(d) = exit_daemon.upgrade() {
                let _runtime = d.rt.enter();
                d.on_exit(&exit_pane, code);
            }
        });
        (sink, on_exit)
    }

    /// Output that the holder kept before this daemon attached. The caller holds the lock, so it goes in here and
    /// not through `on_output`; no client is attached to the pane yet.
    fn take_replay(pane: &mut PaneState, replay: &[u8]) {
        if replay.is_empty() {
            return;
        }
        pane.scrollback.push(replay);
        Self::take_screen_bytes(pane, replay);
    }

    fn take_screen_bytes(pane: &mut PaneState, replay: &[u8]) {
        if let Some(screen) = pane.screen.as_mut() {
            screen.write(replay);
            // Old output: its probes were answered or missed long ago, and an answer now would reach the program as typed text.
            screen.take_signals();
        }
        pane.last_output_ms = now_ms();
    }

    /// Reattaches a pane whose holder outlived the previous daemon. The process, its turn, and its children never stopped.
    fn reattach_pty(self: &Arc<Self>, inner: &mut Inner, pane_id: &str) -> Result<()> {
        let (sink, on_exit) = self.pty_sinks(pane_id);
        let (session, replay) = PtySession::attach(&crate::holder::socket_path(&self.paths.pty_dir, pane_id), sink, on_exit)?;
        let saved = self.take_saved_screen(pane_id);
        let pane = inner.panes.get_mut(pane_id).ok_or_else(|| anyhow!("pane missing"))?;
        let (cols, rows) = (pane.row.cols.max(2), pane.row.rows.max(2));
        let resumed = saved.and_then(|(screen, tail)| resume_point(&replay, &tail).map(|at| (screen, at))).and_then(|(saved, at)| {
            let screen = pane.screen.as_mut()?;
            screen.load(&saved).then(|| {
                screen.resize(cols, rows);
                at
            })
        });
        match resumed {
            Some(at) => {
                pane.scrollback.push(&replay);
                Self::take_screen_bytes(pane, &replay[at..]);
            }
            None => {
                // The replay was drawn at the pane's size and may have lost its setup, such as the switch to the
                // alternate screen, to the holder's cut: the saved modes come first.
                if let Some(screen) = pane.screen.as_mut() {
                    screen.resize(cols, rows);
                    screen.write(&pane.scrollback.screen_and_modes());
                }
                Self::take_replay(pane, &replay);
            }
        }
        let _ = session.resize(cols, rows);
        pane.pty = Some(Arc::new(session));
        pane.exit_code = None;
        if pane.scrollback.modes().alt_screen() {
            self.repaint(inner, pane_id);
        }
        Ok(())
    }

    fn show_output(inner: &mut Inner, pane_id: &str, bytes: &[u8]) {
        let Some(pane) = inner.panes.get_mut(pane_id) else { return };
        pane.scrollback.push(bytes);
        let signals = pane.screen.as_mut().map(|screen| {
            screen.write(bytes);
            screen.take_signals()
        });
        let offset = pane.scrollback.end();
        send_output(inner.clients.values().filter(|c| c.attached.contains(pane_id)), pane_id, bytes, offset);
        if let Some(signals) = signals {
            Self::apply_signals(inner, pane_id, signals);
        }
    }

    /// The pane's program asked whether the terminal speaks OSC 7501, or said what it is doing. A report counts as a
    /// lifecycle event: the program says it of itself, as a hook does. See docs/agent-integrations.md.
    fn apply_signals(inner: &mut Inner, pane_id: &str, signals: crate::vt::Signals) {
        if let Some(pty) = inner.panes.get(pane_id).and_then(|p| p.pty.clone()).filter(|_| !signals.replies.is_empty()) {
            let _ = pty.write(&signals.replies);
        }
        if let Some(notice) = signals.notices.into_iter().last().filter(|_| !inner.agents.contains_key(pane_id)) {
            let waiting = inner.store.attention_list().unwrap_or_default().iter().any(|a| a.viewed_at_ms.is_none() && a.pane_id.as_deref() == Some(pane_id));
            if let Some(worktree_id) = inner.panes.get(pane_id).map(|p| p.row.worktree_id.clone()).filter(|_| !waiting) {
                Self::add_attention(inner, &worktree_id, Some(pane_id), AttentionLevel::Attention, notice);
            }
        }
        for report in &signals.reports {
            let Some(status) = crate::program_status::status(report, inner.agents.get(pane_id).map(|a| a.kind)) else { continue };
            let message = status.message.as_deref();
            let (question, activity) = match status.state {
                AgentState::Waiting => (message, None),
                AgentState::Working => (None, message),
                _ => (None, None),
            };
            let at_ms = now_ms();
            let report = AgentReport {
                pane_id: pane_id.to_string(),
                kind: status.kind,
                state: Some(status.state),
                session_ref: None,
                authority: Authority::Lifecycle,
                at_ms,
            };
            Self::apply_report(inner, &report, None, question, activity);
        }
    }

    /// A program that ended without cleaning up can leave the alternate screen and mouse reporting on, and the shell
    /// after it then gets mouse codes as typed text. Called when the pane's shell runs nothing.
    pub(crate) fn disarm_left_modes(inner: &mut Inner, pane_id: &str) {
        let left_on = inner.panes.get(pane_id).is_some_and(|p| p.scrollback.modes().left_on());
        if left_on {
            Self::show_output(inner, pane_id, crate::term_modes::Modes::disarm());
        }
    }

    fn on_output(&self, pane_id: &str, bytes: &[u8]) {
        {
            let mut inner = self.lock();
            if !inner.panes.contains_key(pane_id) {
                return;
            }
            Self::show_output(&mut inner, pane_id, bytes);
            let pane = inner.panes.get_mut(pane_id).expect("checked above");
            pane.last_output_ms = now_ms();
            let hook_running = pane.hook_exit.is_none() && pane.source.as_ref().is_some_and(|s| s.kind == crate::events::HOOK_SOURCE);
            if hook_running {
                pane.hook_exit = crate::events::hook_exit_in(pane.scrollback.last_bytes(bytes.len() + crate::events::HOOK_EXIT_LOOKBACK));
            }
            let hook_ended = hook_running && pane.hook_exit.is_some();
            if hook_ended {
                Self::emit_pane(&mut inner, pane_id);
            }
        }
    }

    /// Types the queued command once the shell has produced output and then gone quiet,
    /// so the line lands after the prompt instead of inside shell start-up output.
    /// While output still flows, a program can hold the tty, so Tomo waits: see `pending_action`.
    pub(crate) fn type_pending_when_quiet(self: &Arc<Self>, pane_id: String) {
        let daemon = self.clone();
        tokio::spawn(async move {
            let started = now_ms();
            loop {
                tokio::time::sleep(std::time::Duration::from_millis(100)).await;
                let ready = {
                    let mut inner = daemon.lock();
                    let Some(pane) = inner.panes.get_mut(&pane_id) else { return };
                    if pane.pending_line.is_none() || pane.pty.is_none() {
                        return;
                    }
                    match pending_action(pane.last_output_ms, now_ms(), started) {
                        Pending::Wait => None,
                        Pending::Type => Some((pane.pending_line.take().unwrap(), pane.pty.clone().unwrap())),
                        Pending::Drop => {
                            let line = pane.pending_line.take().unwrap_or_default();
                            let message = format!("pane {pane_id}: the terminal did not go quiet, so Tomo did not type {line:?}");
                            Daemon::diagnostic(&mut inner, DiagnosticLevel::Warning, "daemon", message);
                            return;
                        }
                    }
                };
                if let Some((line, pty)) = ready {
                    let _ = pty.write(format!("{line}\n").as_bytes());
                    return;
                }
            }
        });
    }

    fn on_exit(self: &Arc<Self>, pane_id: &str, code: Option<i32>) {
        let mut inner = self.lock();
        let Some(pane) = inner.panes.get_mut(pane_id) else { return };
        pane.exit_code = Some(code.unwrap_or(-1));
        let exit = PaneExit {
            pane_id: pane_id.to_string(),
            worktree_id: pane.row.worktree_id.clone(),
            source: pane.source.clone(),
            exit_code: code,
            stop_intent: pane.stop_intent,
        };
        let worktree_id = exit.worktree_id.clone();
        Self::emit(&mut inner, Event::PaneExited { pane_id: pane_id.to_string(), exit_code: code });
        for seam in &self.seams.pane_exited {
            seam(&mut inner, &exit);
        }
        let stop_intent = exit.stop_intent;
        if let Some(agent) = inner.agents.get_mut(pane_id).filter(|a| !matches!(a.state, AgentState::Exited | AgentState::Dead)) {
            let was_waiting = agent.state == AgentState::Waiting;
            agent.state = if ended_as_asked(code, stop_intent) { AgentState::Exited } else { AgentState::Dead };
            agent.seen = false;
            agent.authority = Authority::Lifecycle;
            agent.updated_at_ms = now_ms();
            let agent = agent.clone();
            Self::emit(&mut inner, Event::AgentChanged { agent: agent.clone() });
            Self::record_agent(&mut inner, CoreActivity::AgentExited, &agent, "exited");
            if was_waiting {
                Self::resolve_waiting(&mut inner, pane_id);
            }
            Self::apply_subagents(&mut inner, pane_id, None, now_ms());
        }
        if code == Some(0) {
            let _ = Self::remove_pane(&mut inner, pane_id);
            Self::emit_tabs(&mut inner, &worktree_id);
        } else {
            Self::emit_pane(&mut inner, pane_id);
        }
        drop(inner);
        self.flush_hooks();
    }

    fn persist_scrollback(&self, inner: &Inner, pane_id: &str) {
        if let Some(pane) = inner.panes.get(pane_id) {
            let _ = std::fs::write(self.paths.scrollback_dir.join(format!("{pane_id}.bin")), pane.scrollback.persisted());
        }
    }

    fn remove_pane(inner: &mut Inner, pane_id: &str) -> Option<PaneState> {
        let pane = inner.panes.remove(pane_id)?;
        let mut ev = events::envelope(inner, "pane.closed", Some(&pane.row.worktree_id));
        ev.pane = Some(HookPane { id: pane.row.id.clone(), tab_id: pane.row.tab_id.clone(), cwd: pane.row.cwd.clone() });
        inner.hook_queue.push(ev);
        if let Some(pty) = &pane.pty {
            pty.hangup();
        }
        if inner.agents.remove(pane_id).is_some_and(|a| a.state == AgentState::Waiting) {
            Self::resolve_waiting(inner, pane_id);
        }
        Self::resolve_crashes(inner, pane_id);
        Self::emit(inner, Event::AgentRemoved { pane_id: pane_id.to_string() });
        let _ = inner.store.pane_delete(pane_id);
        let tab_id = pane.row.tab_id.clone();
        if let Some(tab) = inner.tabs.get_mut(&tab_id) {
            match layout::remove(&tab.layout, pane_id) {
                Some(next) => {
                    tab.layout = next;
                    if tab.active_pane_id.as_deref() == Some(pane_id) {
                        tab.active_pane_id = layout::pane_ids(&tab.layout).first().cloned();
                    }
                    let tab = tab.clone();
                    let _ = inner.store.tab_upsert(&tab);
                }
                None => {
                    let worktree_id = tab.worktree_id.clone();
                    let was_active = tab.is_active;
                    inner.tabs.remove(&tab_id);
                    let _ = inner.store.tab_delete(&tab_id);
                    if was_active {
                        Self::activate_recent_tab(inner, &worktree_id);
                    }
                }
            }
        }
        Some(pane)
    }

    pub(crate) fn create_tab(inner: &mut Inner, worktree_id: &str, title: Option<String>) -> TabRow {
        let position = inner.tabs.values().filter(|t| t.worktree_id == worktree_id).map(|t| t.position).max().map_or(0, |p| p + 1);
        for t in inner.tabs.values_mut().filter(|t| t.worktree_id == worktree_id) {
            t.is_active = false;
        }
        let tab = TabRow {
            id: new_id(),
            worktree_id: worktree_id.to_string(),
            title: title.unwrap_or_else(|| format!("Tab {}", position + 1)),
            position,
            layout: LayoutNode::Leaf { pane_id: String::new() },
            active_pane_id: None,
            is_active: true,
            pinned: false,
        };
        inner.tabs.insert(tab.id.clone(), tab.clone());
        tab
    }

    /// Creates the pane row in memory and in the store, then starts its PTY.
    pub(crate) fn create_pane(self: &Arc<Self>, inner: &mut Inner, tab_id: &str, worktree_id: &str, cwd: PathBuf, spec: PaneSpec<'_>) -> Result<Id> {
        let PaneSpec { command, title, agent_kind, session_ref, pending_line, origin } = spec;
        let id = new_id();
        let row = PaneRow {
            id: id.clone(),
            tab_id: tab_id.to_string(),
            worktree_id: worktree_id.to_string(),
            user_title: title,
            cwd,
            cols: 120,
            rows: 30,
            agent_kind,
            session_ref: session_ref.clone(),
            created_at_ms: now_ms(),
            kind: PaneKind::Terminal,
            editor: None,
            sleep: None,
            keep_awake: false,
        };
        inner.store.pane_upsert(&row)?;
        inner.panes.insert(
            id.clone(),
            PaneState {
                row,
                pty: None,
                origin,
                exit_code: None,
                process_title: None,
                process_cmd: None,
                pending_line,
                last_output_ms: 0,
                scrollback: Scrollback::default(),
                screen: crate::vt::screen_for(
                    crate::vt::VtEngine::parse(&inner.config.vt_engine).unwrap_or_default(),
                    120,
                    30,
                    inner.config.scrollback_lines as usize,
                ),
                stop_intent: false,
                hook_exit: None,
                source: None,
                size_gen: 0,
                repaint_pending: false,
                sleep: Default::default(),
            },
        );
        if let Some(kind) = agent_kind {
            let presence = AgentPresence {
                pane_id: id.clone(),
                worktree_id: worktree_id.to_string(),
                kind,
                state: AgentState::Unknown,
                session_ref,
                authority: Authority::Unknown,
                updated_at_ms: now_ms(),
                pid: None,
                estimated: false,
                seen: false,
                subagents: Vec::new(),
                sleep: None,
                activity: None,
            };
            inner.agents.insert(id.clone(), presence.clone());
            Self::emit(inner, Event::AgentChanged { agent: presence.clone() });
            Self::record_agent(inner, CoreActivity::AgentStarted, &presence, "started");
        }
        if let Err(e) = self.start_pty(inner, &id, command) {
            inner.panes.remove(&id);
            inner.agents.remove(&id);
            let _ = inner.store.pane_delete(&id);
            return Err(e);
        }
        let mut ev = events::envelope(inner, "pane.created", Some(worktree_id));
        ev.pane = inner.panes.get(&id).map(|p| HookPane { id: p.row.id.clone(), tab_id: p.row.tab_id.clone(), cwd: p.row.cwd.clone() });
        inner.hook_queue.push(ev);
        Ok(id)
    }

    fn terminal_only(inner: &Inner, pane_id: &str) -> Result<(), RpcError> {
        match inner.panes.get(pane_id) {
            None => Err(err(ErrorCode::NotFound, "pane not found")),
            Some(p) if !p.row.kind.has_pty() => Err(err(ErrorCode::BadRequest, "editor panes have no terminal")),
            Some(_) => Ok(()),
        }
    }

    pub(crate) fn place_pane(inner: &mut Inner, tab_id: &str, pane_id: &str, split_from: Option<&str>, direction: SplitDirection) {
        let Some(tab) = inner.tabs.get_mut(tab_id) else { return };
        let target = split_from.map(str::to_string).or_else(|| tab.active_pane_id.clone());
        tab.layout = match (&tab.layout, target) {
            (LayoutNode::Leaf { pane_id: p }, _) if p.is_empty() => layout::leaf(pane_id),
            (node, Some(t)) if layout::contains(node, &t) => layout::split(node, &t, direction, pane_id, &new_id()),
            (node, _) => {
                let last = layout::pane_ids(node).last().cloned().unwrap_or_default();
                layout::split(node, &last, direction, pane_id, &new_id())
            }
        };
        tab.active_pane_id = Some(pane_id.to_string());
        let tab = tab.clone();
        let _ = inner.store.tab_upsert(&tab);
    }

    fn worktree_for_spawn(worktrees: &HashMap<Id, WorktreeState>, worktree_id: Option<&str>, cwd: Option<&Path>) -> Result<(Id, PathBuf), RpcError> {
        if let Some(id) = worktree_id {
            let w = worktrees.get(id).ok_or_else(|| err(ErrorCode::NotFound, format!("worktree {id} not found")))?;
            return Ok((w.id.clone(), cwd.filter(|c| c.is_dir()).map(Path::to_path_buf).unwrap_or_else(|| w.path.clone())));
        }
        let cwd = cwd.ok_or_else(|| err(ErrorCode::BadRequest, "worktree_id or cwd required"))?;
        let id = Self::resolve_worktree(worktrees, cwd).ok_or_else(|| err(ErrorCode::NotFound, format!("{} is not inside a known worktree", cwd.display())))?;
        Ok((id, cwd.to_path_buf()))
    }

    pub(crate) fn active_tab(inner: &Inner, worktree_id: &str) -> Option<Id> {
        let mut tabs: Vec<&TabRow> = inner.tabs.values().filter(|t| t.worktree_id == worktree_id).collect();
        tabs.sort_by_key(|t| (!t.is_active, t.position));
        tabs.first().map(|t| t.id.clone())
    }

    pub(crate) fn spawn_in_worktree(self: &Arc<Self>, inner: &mut Inner, worktree_id: &str, cwd: PathBuf, spec: SpawnSpec<'_>) -> Result<(Id, Id), RpcError> {
        let SpawnSpec { tab_id, split_from, direction, command, title, agent } = spec;
        let crowded =
            |inner: &Inner, t: &str| inner.tabs.get(t).is_some_and(|tab| layout::pane_ids(&tab.layout).len() >= inner.config.max_panes_per_tab as usize);
        let tab_id = match tab_id
            .map(str::to_string)
            .or_else(|| split_from.and_then(|p| inner.panes.get(p)).map(|p| p.row.tab_id.clone()))
            .or_else(|| Self::active_tab(inner, worktree_id))
        {
            Some(t) if inner.tabs.contains_key(&t) && !(tab_id.is_none() && crowded(inner, &t)) => t,
            _ => Self::create_tab(inner, worktree_id, None).id,
        };
        let (kind, session_ref, pending) = match agent {
            Some((k, s, line)) => (Some(k), s, Some(line)),
            None => (None, None, None),
        };
        let pane_id = self
            .create_pane(
                inner,
                &tab_id,
                worktree_id,
                cwd,
                PaneSpec { command, title, agent_kind: kind, session_ref, pending_line: pending, ..PaneSpec::default() },
            )
            .map_err(internal)?;
        Self::place_pane(inner, &tab_id, &pane_id, split_from, direction);
        Self::touch(inner, worktree_id);
        Self::emit_tabs(inner, worktree_id);
        Self::emit_pane(inner, &pane_id);
        Ok((tab_id, pane_id))
    }

    fn pane_has_children(inner: &Inner, pane_id: &str) -> bool {
        let Some(pid) = inner.panes.get(pane_id).and_then(|p| p.pty.as_ref()).map(|p| p.pid) else { return false };
        !procs::descendants(&inner.proc_rows, pid).is_empty()
    }

    // ------------------------------------------------------------- restore

    pub fn restore(self: &Arc<Self>) -> Result<()> {
        let mut inner = self.lock();
        let engine = inner.config.vt_engine.clone();
        let scrollback_lines = inner.config.scrollback_lines as usize;
        let mut panes = inner.store.panes()?;
        let title_of = |pane: &str| {
            let row = panes.iter().find(|r| r.id == pane)?;
            row.user_title.clone().or_else(|| row.agent_kind.map(|k| k.label().to_string()))
        };
        let retired = |pane: &Id| panes.iter().any(|r| r.id == *pane && r.kind == PaneKind::Browser);
        let stored: Vec<TabRow> =
            inner.store.tabs()?.into_iter().map(|t| TabRow { active_pane_id: t.active_pane_id.clone().filter(|p| !retired(p)), ..t }).collect();
        let (tabs, moved) = crate::spaces::one_pane_per_tab(stored, title_of, new_id);
        if !moved.is_empty() {
            tabs.iter().try_for_each(|t| inner.store.tab_upsert(t))?;
            for (pane, tab) in &moved {
                if let Some(row) = panes.iter_mut().find(|r| r.id == *pane) {
                    row.tab_id = tab.clone();
                    inner.store.pane_upsert(row)?;
                }
            }
            tracing::info!("tabs only: {} panes of split tabs moved into tabs of their own", moved.len());
        }
        let referenced: HashSet<Id> = tabs.iter().flat_map(|t| layout::pane_ids(&t.layout)).collect();
        for t in &tabs {
            inner.tabs.insert(t.id.clone(), t.clone());
        }
        for row in panes {
            if !referenced.contains(&row.id) || row.kind == PaneKind::Browser {
                let _ = inner.store.pane_delete(&row.id);
                continue;
            }
            let saved = std::fs::read(self.paths.scrollback_dir.join(format!("{}.bin", row.id))).ok();
            if let Some(kind) = row.agent_kind {
                inner.agents.insert(
                    row.id.clone(),
                    AgentPresence {
                        pane_id: row.id.clone(),
                        worktree_id: row.worktree_id.clone(),
                        kind,
                        state: AgentState::Unknown,
                        session_ref: row.session_ref.clone(),
                        authority: Authority::Unknown,
                        updated_at_ms: now_ms(),
                        pid: None,
                        estimated: false,
                        seen: false,
                        subagents: Vec::new(),
                        sleep: row.sleep.as_ref().map(|_| Sleep::Asleep),
                        activity: None,
                    },
                );
            }
            inner.panes.insert(
                row.id.clone(),
                PaneState {
                    row: row.clone(),
                    pty: None,
                    origin: PaneOrigin::Live,
                    exit_code: None,
                    process_title: None,
                    process_cmd: None,
                    pending_line: None,
                    last_output_ms: 0,
                    scrollback: saved.as_deref().map(Scrollback::with_modes_of).unwrap_or_default(),
                    screen: crate::vt::screen_for(crate::vt::VtEngine::parse(&engine).unwrap_or_default(), 120, 30, scrollback_lines),
                    stop_intent: false,
                    hook_exit: None,
                    source: None,
                    size_gen: 0,
                    repaint_pending: false,
                    sleep: Default::default(),
                },
            );
            let reattached = crate::holder::socket_path(&self.paths.pty_dir, &row.id).exists()
                && self.reattach_pty(&mut inner, &row.id).map_err(|e| tracing::info!("pane {} has no live holder: {e}", row.id)).is_ok();
            let asleep = row.sleep.as_ref().map(|_| Sleep::Asleep);
            if reattached || asleep.is_some() {
                if let Some(saved) = inner.store.pane_agent_load(&row.id).filter(|a| row.agent_kind == Some(a.kind)) {
                    inner.agents.insert(row.id.clone(), AgentPresence { worktree_id: row.worktree_id.clone(), pid: None, sleep: asleep, ..saved });
                }
            }
            if reattached {
                continue;
            }
            let resume_ref = match asleep {
                Some(_) => None,
                None => row.session_ref.clone().or_else(|| row.agent_kind.and_then(|k| providers::provider(k).resume_without_session).map(str::to_string)),
            };
            let (origin, pending) = match (row.agent_kind, resume_ref.as_deref()) {
                (Some(kind), Some(session)) => {
                    let plan = providers::launch(&inner.config, kind, Some(session), &self.paths.integrations_dir, &[]);
                    (PaneOrigin::Resumed, Some(plan.line()))
                }
                _ => (PaneOrigin::Restored, None),
            };
            let mut scrollback = saved.map(Scrollback::from_bytes).unwrap_or_default();
            if scrollback.modes().left_on() {
                scrollback.push(crate::term_modes::Modes::disarm());
            }
            scrollback.push("\r\n\x1b[2m──── before the restart ────\x1b[0m\r\n".as_bytes());
            if row.agent_kind.is_some() {
                let _ = inner.store.attention_resolve_waiting(&row.id, now_ms());
            }
            if let Some(pane) = inner.panes.get_mut(&row.id) {
                pane.origin = origin;
                pane.pending_line = pending;
                if let Some(screen) = pane.screen.as_mut() {
                    screen.resize(row.cols.max(2), row.rows.max(2));
                    screen.write(&scrollback.snapshot());
                    screen.take_signals();
                }
                pane.scrollback = scrollback;
            }
            if let Err(e) = self.start_pty(&mut inner, &row.id, None) {
                tracing::warn!("restore pane {}: {e}", row.id);
            }
        }
        self.end_orphan_holders(&inner);
        self.remove_unused_screens();
        if let Err(e) = inner.store.attention_resolve_orphans(now_ms()) {
            tracing::warn!("resolve attention of closed panes: {e}");
        }
        let empty_tabs: Vec<TabRow> =
            inner.tabs.values().filter(|t| layout::pane_ids(&t.layout).iter().all(|p| !inner.panes.contains_key(p))).cloned().collect();
        for tab in empty_tabs {
            inner.tabs.remove(&tab.id);
            let _ = inner.store.tab_delete(&tab.id);
            if tab.is_active {
                Self::activate_recent_tab(&mut inner, &tab.worktree_id);
            }
        }
        let fixups: Vec<TabRow> = inner
            .tabs
            .values()
            .filter_map(|t| {
                let missing: Vec<Id> = layout::pane_ids(&t.layout).into_iter().filter(|p| !inner.panes.contains_key(p)).collect();
                if missing.is_empty() {
                    return None;
                }
                let layout = missing.iter().try_fold(t.layout.clone(), |l, p| layout::remove(&l, p))?;
                let active_pane_id = t.active_pane_id.clone().filter(|p| !missing.contains(p)).or_else(|| layout::pane_ids(&layout).first().cloned());
                Some(TabRow { layout, active_pane_id, ..t.clone() })
            })
            .collect();
        for t in fixups {
            let _ = inner.store.tab_upsert(&t);
            inner.tabs.insert(t.id.clone(), t);
        }
        let _ = inner.store.attention_prune(200);
        Ok(())
    }

    /// Ends every pane: `tomo daemon stop --kill-panes`, and tests. A daemon stop is never a crash, so every pane carries stop intent first.
    pub fn shutdown(&self) {
        let pids: Vec<u32> = {
            let mut inner = self.lock();
            for pane in inner.panes.values_mut() {
                pane.stop_intent = true;
            }
            for id in inner.panes.keys() {
                self.persist_scrollback(&inner, id);
            }
            inner.panes.values().filter_map(|p| p.pty.as_ref()).map(|pty| {
                pty.hangup();
                pty.pid
            }).collect()
        };
        wait_until_gone(&pids, std::time::Duration::from_secs(2));
    }

    /// Stops the daemon and leaves every pane running in its holder, for the next daemon to reattach.
    /// The scrollback still goes to disk, for the case where a holder does not survive, such as a reboot. So does each
    /// exact screen with the output tail that ends it: the next daemon picks the screen up where the replay matches.
    pub fn detach_panes(&self) {
        let inner = self.lock();
        for (id, pane) in &inner.panes {
            if let Some(saved) = pane.screen.as_ref().and_then(|s| s.save()) {
                let _ = std::fs::write(self.paths.scrollback_dir.join(format!("{id}.screen")), saved);
                let _ = std::fs::write(self.paths.scrollback_dir.join(format!("{id}.tail")), pane.scrollback.last_bytes(SCREEN_TAIL_BYTES));
            }
            self.persist_scrollback(&inner, id);
        }
        for pane in inner.panes.values() {
            if let Some(pty) = &pane.pty {
                pty.detach();
            }
        }
    }

    /// Hangs up a holder that no pane owns, such as one whose pane row a crash lost, so no process lives on unseen.
    fn end_orphan_holders(&self, inner: &Inner) {
        let Ok(entries) = std::fs::read_dir(&self.paths.pty_dir) else { return };
        let orphans = entries.flatten().map(|e| e.path()).filter(|p| {
            let pane_id = p.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
            p.extension().is_some_and(|x| x == "sock") && !inner.panes.contains_key(&pane_id)
        });
        for socket in orphans {
            match PtySession::end_holder(&socket) {
                Ok(()) => tracing::info!("ended the orphan holder {}", socket.display()),
                Err(_) => {
                    let _ = std::fs::remove_file(&socket);
                }
            }
        }
    }

    // -------------------------------------------------------------- agents

    /// True while a process in the pane's tree is an agent of `kind`.
    fn pane_runs(inner: &Inner, pane_id: &str, kind: AgentKind) -> bool {
        crate::monitor::classify_all(inner).iter().any(|p| p.pane_id.as_deref() == Some(pane_id) && providers::detect(&p.name, &p.cmd) == Some(kind))
    }

    /// Folds one report into the presence. `question` is what the agent asks, when it starts to wait.
    pub fn apply_report(inner: &mut Inner, report: &AgentReport, pid: Option<u32>, question: Option<&str>, activity: Option<&str>) {
        let Some(worktree_id) = inner.panes.get(&report.pane_id).map(|p| p.row.worktree_id.clone()) else { return };
        let pid = pid.or_else(|| inner.agents.get(&report.pane_id).and_then(|a| a.pid));
        let previous = inner.agents.get(&report.pane_id).map(|a| a.state);
        let Some(next) = agents::merge(inner.agents.get(&report.pane_id), report, &worktree_id, pid) else { return };
        let next = AgentPresence { activity: activity.map(str::to_string).or(next.activity).filter(|_| next.state == AgentState::Working), ..next };
        if let Some(pane) = inner.panes.get_mut(&report.pane_id) {
            if pane.row.session_ref != next.session_ref || pane.row.agent_kind != Some(next.kind) {
                pane.row.session_ref = next.session_ref.clone();
                pane.row.agent_kind = Some(next.kind);
                let row = pane.row.clone();
                let _ = inner.store.pane_upsert(&row);
            }
        }
        inner.agents.insert(report.pane_id.clone(), next.clone());
        Self::emit(inner, Event::AgentChanged { agent: next.clone() });
        Self::emit_pane(inner, &report.pane_id);
        if previous.is_none() {
            Self::record_agent(inner, CoreActivity::AgentStarted, &next, "started");
        }
        if previous != Some(next.state) && next.state != AgentState::Unknown {
            Self::touch(inner, &worktree_id);
            let name = if previous.is_none() { "agent.started".to_string() } else { format!("agent.{}", next.state.name()) };
            let mut ev = events::envelope(inner, &name, Some(&worktree_id));
            ev.pane = inner.panes.get(&report.pane_id).map(|p| HookPane { id: p.row.id.clone(), tab_id: p.row.tab_id.clone(), cwd: p.row.cwd.clone() });
            ev.agent = Some(HookAgent { kind: next.kind, state: next.state, session_ref: next.session_ref.clone() });
            inner.hook_queue.push(ev);
        }
        if next.state == AgentState::Waiting && previous != Some(AgentState::Waiting) {
            let message = question.map_or_else(|| format!("{} is waiting for you", next.kind.label()), str::to_string);
            let attention_id = Self::add_attention(inner, &worktree_id, Some(&report.pane_id), AttentionLevel::Attention, message);
            let repeat =
                Self::recorded_recently(inner, CoreActivity::AgentWaiting, activity::WAITING_REPEAT_MS, |a| a.pane_id.as_deref() == Some(&report.pane_id));
            if !repeat {
                let mut ev = Self::agent_event(CoreActivity::AgentWaiting, &next, "is waiting for you");
                ev.attention_id = attention_id;
                Self::record(inner, ev);
            }
        }
        if next.state == AgentState::Exited && previous != Some(AgentState::Exited) {
            Self::record_agent(inner, CoreActivity::AgentExited, &next, "exited");
        }
        if next.state != AgentState::Waiting && previous == Some(AgentState::Waiting) {
            Self::resolve_waiting(inner, &report.pane_id);
        }
    }

    /// Folds one subagent event into the presence, then keeps what the parent's state allows.
    /// Someone looked at the pane: a finished turn becomes idle, and a dead agent counts as seen.
    fn agent_seen(inner: &mut Inner, pane_id: &str) {
        let Some(cur) = inner.agents.get(pane_id) else { return };
        let next = match cur.state {
            AgentState::Done => AgentPresence { state: AgentState::Idle, seen: true, ..cur.clone() },
            _ if cur.seen => return,
            _ => AgentPresence { seen: true, ..cur.clone() },
        };
        inner.agents.insert(pane_id.to_string(), next.clone());
        Self::emit(inner, Event::AgentChanged { agent: next });
    }

    fn apply_subagents(inner: &mut Inner, pane_id: &str, event: Option<&SubagentEvent>, at_ms: u64) {
        let Some(cur) = inner.agents.get(pane_id) else { return };
        let applied = event.map_or_else(|| cur.subagents.clone(), |e| subagents::apply(&cur.subagents, e, at_ms));
        let next = subagents::settle(&applied, cur.state);
        if next == cur.subagents {
            return;
        }
        let agent = AgentPresence { subagents: next, ..cur.clone() };
        inner.agents.insert(pane_id.to_string(), agent.clone());
        Self::emit(inner, Event::AgentChanged { agent });
    }

    pub(crate) fn resolve_crashes(inner: &mut Inner, pane_id: &str) {
        for id in inner.store.attention_resolve_crashes(pane_id, now_ms()).unwrap_or_default() {
            Self::emit(inner, Event::AttentionResolved { id });
        }
    }

    fn resolve_waiting(inner: &mut Inner, pane_id: &str) {
        for id in inner.store.attention_resolve_waiting(pane_id, now_ms()).unwrap_or_default() {
            Self::emit(inner, Event::AttentionResolved { id });
        }
    }

    fn add_attention(inner: &mut Inner, worktree_id: &str, pane_id: Option<&str>, level: AttentionLevel, message: String) -> Option<Id> {
        let duplicate = inner
            .store
            .attention_list()
            .unwrap_or_default()
            .iter()
            .any(|a| a.viewed_at_ms.is_none() && a.pane_id.as_deref() == pane_id && pane_id.is_some() && a.message == message);
        if duplicate {
            return None;
        }
        let item = AttentionItem {
            id: new_id(),
            worktree_id: worktree_id.to_string(),
            pane_id: pane_id.map(str::to_string),
            level,
            message,
            created_at_ms: now_ms(),
            viewed_at_ms: None,
            kind: AttentionKind::Waiting,
            url: None,
            agent_kind: pane_id.and_then(|p| inner.agents.get(p)).map(|a| a.kind),
            resolved_at_ms: None,
        };
        let id = item.id.clone();
        Self::push_attention(inner, item);
        Some(id)
    }

    pub(crate) fn push_attention(inner: &mut Inner, item: AttentionItem) {
        let _ = inner.store.attention_insert(&item);
        let mut ev = events::envelope(inner, "attention.created", Some(&item.worktree_id));
        ev.attention = Some(item.clone());
        ev.pane = item.pane_id.as_deref().and_then(|p| Self::hook_pane(inner, p));
        inner.hook_queue.push(ev);
        Self::emit(inner, Event::AttentionAdded { item });
    }

    fn agent_event(kind: CoreActivity, agent: &AgentPresence, verb: &str) -> ActivityEvent {
        let mut ev = activity::event(kind, Some(&agent.worktree_id), format!("{} {verb}", agent.kind.label()));
        ev.pane_id = Some(agent.pane_id.clone());
        ev.agent_kind = Some(agent.kind);
        ev.payload = json!({ "session_ref": agent.session_ref });
        ev
    }

    fn record_agent(inner: &mut Inner, kind: CoreActivity, agent: &AgentPresence, verb: &str) {
        Self::record(inner, Self::agent_event(kind, agent, verb));
    }

    fn worktree_name(inner: &Inner, worktree_id: &str) -> String {
        inner.worktrees.get(worktree_id).map(|w| Self::worktree_view(inner, w).name).unwrap_or_else(|| worktree_id.to_string())
    }

    pub fn meta_row_of(inner: &Inner, w: &WorktreeState, metadata: WorktreeMetadata) -> MetaRow {
        let stored = inner.store.meta_one(&w.id).ok().flatten();
        let archived_branch = stored.as_ref().and_then(|m| m.archived_branch.clone());
        let infra_name = stored.as_ref().and_then(|m| m.infra_name.clone());
        MetaRow {
            id: w.id.clone(),
            repo_id: w.repo_id.clone(),
            path: w.path.clone(),
            gitdir: w.gitdir.clone(),
            metadata,
            last_active_ms: w.last_active_ms,
            first_seen_ms: w.first_seen_ms,
            archived_at_ms: w.archived_at_ms,
            archived_branch,
            infra_name,
        }
    }

    fn close_worktree_panes(inner: &mut Inner, worktree_id: &str) {
        let tab_ids: Vec<Id> = inner.tabs.values().filter(|t| t.worktree_id == worktree_id).map(|t| t.id.clone()).collect();
        for tab_id in tab_ids {
            let panes = inner.tabs.get(&tab_id).map(|t| layout::pane_ids(&t.layout)).unwrap_or_default();
            for pane_id in panes {
                Self::set_stop_intent(inner, &pane_id);
                if let Some(pid) = inner.panes.get(&pane_id).and_then(|p| p.pty.as_ref()).map(|p| p.pid) {
                    let rows = inner.procs.refresh(&[], false);
                    procs::kill_descendants_now(&rows, pid);
                }
                Self::remove_pane(inner, &pane_id);
            }
            inner.tabs.remove(&tab_id);
            let _ = inner.store.tab_delete(&tab_id);
        }
        Self::emit_tabs(inner, worktree_id);
    }

    /// Makes every non-ignored change recoverable from the branch before the tree goes away.
    async fn archive_checkpoint(path: &Path, mode: CheckpointMode) -> Result<Option<String>, RpcError> {
        if mode == CheckpointMode::Discard {
            return Ok(None);
        }
        // A tree without its `.git` file is what a remove that stopped halfway leaves. Git cannot commit from it,
        // and its branch already holds everything that Git knew of, so there is nothing to checkpoint.
        if git::gitdir_name(path).is_none() {
            return Ok(None);
        }
        let s = git::summary(path).await.map_err(|e| err(ErrorCode::Git, e.to_string()))?;
        if s.detached {
            return Err(err(ErrorCode::Conflict, "worktree is on a detached HEAD; check out a branch first, or archive with --discard"));
        }
        if s.conflicts > 0 {
            return Err(err(ErrorCode::Conflict, format!("worktree has {} unresolved conflicts; resolve them first, or archive with --discard", s.conflicts)));
        }
        if !s.dirty {
            return Ok(None);
        }
        if mode == CheckpointMode::RequireClean {
            return Err(err(ErrorCode::Conflict, "worktree has uncommitted changes; commit them, archive without --no-checkpoint, or use --discard"));
        }
        git::checkpoint(path, "tomo: archive checkpoint").await.map_err(|e| err(ErrorCode::Git, format!("checkpoint commit failed: {e}")))
    }

    async fn archive_worktree(self: &Arc<Self>, worktree_id: &str, checkpoint: CheckpointMode) -> Result<Value, RpcError> {
        let (target, event) = {
            let mut inner = self.lock();
            let w = inner.worktrees.get(worktree_id).ok_or_else(|| err(ErrorCode::NotFound, "worktree not found"))?.clone();
            let target = archive_target(&w, &inner.repos, &inner.archiving)?;
            inner.archiving.insert(worktree_id.to_string());
            Self::emit(&mut inner, Event::WorktreeArchiving { worktree_id: worktree_id.to_string() });
            let worktrees = Self::worktree_views(&inner);
            Self::emit(&mut inner, Event::WorktreesChanged { worktrees });
            let event = events::envelope(&inner, "worktree.before_archive", Some(worktree_id));
            (target, event)
        };
        let result = self.archive_steps(worktree_id, &target.path, &target.repo_path, &target.branch, event, checkpoint).await;
        let mut inner = self.lock();
        inner.archiving.remove(worktree_id);
        match result {
            Ok(result) => {
                let ev = events::envelope(&inner, "worktree.archived", Some(worktree_id));
                inner.hook_queue.push(ev);
                let title = format!("{} archived", Self::worktree_name(&inner, worktree_id));
                let mut ev = activity::event(CoreActivity::Archived, Some(worktree_id), title);
                ev.detail = result.checkpoint_commit.as_ref().map(|c| format!("checkpoint {}", &c[..c.len().min(7)]));
                ev.payload = json!({ "branch": result.branch, "checkpoint_commit": result.checkpoint_commit, "head": target.head });
                Self::record(&mut inner, ev);
                let worktrees = Self::worktree_views(&inner);
                Self::emit(&mut inner, Event::WorktreesChanged { worktrees });
                drop(inner);
                self.flush_hooks();
                ok(result)
            }
            Err(e) => {
                let worktrees = Self::worktree_views(&inner);
                Self::emit(&mut inner, Event::WorktreesChanged { worktrees });
                Err(e)
            }
        }
    }

    async fn archive_steps(
        self: &Arc<Self>,
        worktree_id: &str,
        path: &Path,
        repo_path: &Path,
        branch: &str,
        event: HookEvent,
        checkpoint: CheckpointMode,
    ) -> Result<ArchiveResult, RpcError> {
        if let Err(run) = self.gate(event).await {
            return Err(err(ErrorCode::Aborted, format!("before_archive hook refused ({}): {}", run.command, run.output_tail.lines().last().unwrap_or(""))));
        }
        let checkpoint_commit = Self::archive_checkpoint(path, checkpoint).await?;
        {
            let mut inner = self.lock();
            Self::close_worktree_panes(&mut inner, worktree_id);
        }
        git::worktree_remove(repo_path, path).await.map_err(|e| err(ErrorCode::Git, e.to_string()))?;
        {
            let inner = self.lock();
            let Some(w) = inner.worktrees.get(worktree_id).cloned() else { return Err(err(ErrorCode::NotFound, "worktree not found")) };
            let mut row = Self::meta_row_of(&inner, &w, w.metadata.clone());
            row.archived_at_ms = Some(now_ms());
            row.archived_branch = (!branch.is_empty()).then(|| branch.to_string());
            inner.store.meta_upsert(&row).map_err(internal)?;
        }
        self.discover(Summaries::Cached).await.map_err(internal)?;
        Ok(ArchiveResult { worktree_id: worktree_id.to_string(), branch: (!branch.is_empty()).then(|| branch.to_string()), checkpoint_commit })
    }

    async fn restore_worktree(self: &Arc<Self>, worktree_id: &str) -> Result<Value, RpcError> {
        let (target, row) = {
            let inner = self.lock();
            let w = inner.worktrees.get(worktree_id).ok_or_else(|| err(ErrorCode::NotFound, "worktree not found"))?;
            let row = Self::meta_row_of(&inner, w, w.metadata.clone());
            (restore_target(w, &inner.repos, &row)?, row)
        };
        let RestoreTarget { path, repo_path, branch } = target;
        if !git::branch_exists(&repo_path, &branch).await {
            return Err(err(ErrorCode::Git, format!("branch {branch} no longer exists; create the worktree again from another ref")));
        }
        let path = if path.parent().is_some_and(|p| p.is_dir()) {
            path
        } else {
            let parent = config::worktree_parent(self.lock().config.worktree_parent_dir.as_deref(), &repo_path);
            let _ = std::fs::create_dir_all(&parent);
            parent.join(path.file_name().map(|n| n.to_os_string()).unwrap_or_default())
        };
        git::worktree_add(&repo_path, &path, &branch, false, None).await.map_err(|e| err(ErrorCode::Git, e.to_string()))?;
        let id = path_id(&canonical(&path));
        {
            let mut inner = self.lock();
            inner.store.meta_upsert(&MetaRow { archived_at_ms: None, archived_branch: None, path: path.clone(), ..row }).map_err(internal)?;
            if id != worktree_id {
                if let Err(e) = self.rebind(&mut inner, worktree_id, &id, &canonical(&path)) {
                    tracing::warn!("restore {worktree_id}: rebind to {id}: {e}");
                }
            }
        }
        self.discover(Summaries::Cached).await.map_err(internal)?;
        let mut inner = self.lock();
        let ev = events::envelope(&inner, "worktree.restored", Some(&id));
        inner.hook_queue.push(ev);
        let title = format!("{} restored", Self::worktree_name(&inner, &id));
        let mut ev = activity::event(CoreActivity::Restored, Some(&id), title);
        ev.payload = json!({ "branch": branch });
        Self::record(&mut inner, ev);
        let view = inner.worktrees.get(&id).map(|w| Self::worktree_view(&inner, w));
        drop(inner);
        self.flush_hooks();
        view.ok_or_else(|| err(ErrorCode::Internal, "restored worktree not discovered")).and_then(ok)
    }

    // ------------------------------------------------------------ dispatch

    /// Marks the client subscribed and builds the Core part of the snapshot. `dispatch.rs` adds the addon fields.
    pub fn subscribe(&self, client_id: u64) -> Result<CoreSnapshot, RpcError> {
        tracing::info!("client {client_id} subscribed");
        let mut inner = self.lock();
        if let Some(c) = inner.clients.get_mut(&client_id) {
            c.subscribed = true;
        }
        let attention = inner.store.attention_list().map_err(internal)?;
        let ui_state = inner.store.kv_get("ui_state").map_err(internal)?.and_then(|s| serde_json::from_str::<Value>(&s).ok()).unwrap_or(Value::Null);
        Ok(CoreSnapshot {
            status: self.status(&inner),
            config: inner.config.clone(),
            repos: Self::repo_views(&inner),
            worktrees: Self::worktree_views(&inner),
            tabs: Self::all_tabs(&inner),
            panes: Self::pane_views(&inner, None),
            agents: inner.agents.values().cloned().collect(),
            attention,
            resources: inner.resources.clone(),
            machines: vec![],
            forwards: crate::ports::views(&inner),
            ui_state,
        })
    }

    async fn checkpoint_resolve(self: &Arc<Self>, id: Id) -> Result<Value, RpcError> {
        let mut inner = self.lock();
        let item = inner.store.attention_get(&id).map_err(internal)?.ok_or_else(|| err(ErrorCode::NotFound, "attention item not found"))?;
        if item.resolved_at_ms.is_some() {
            return ok(item);
        }
        let now = now_ms();
        inner.store.attention_resolve(&id, now).map_err(internal)?;
        let item = AttentionItem { resolved_at_ms: Some(now), ..item };
        Self::emit(&mut inner, Event::AttentionResolved { id: id.clone() });
        let mut ev = activity::event(CoreActivity::CheckpointResolved, Some(&item.worktree_id), format!("{} resolved", item.message));
        ev.pane_id = item.pane_id.clone();
        ev.agent_kind = item.agent_kind;
        ev.payload = json!({ "kind": item.kind, "url": item.url });
        ev.attention_id = Some(id);
        Self::record(&mut inner, ev);
        let mut hook = events::envelope(&inner, "checkpoint.resolved", Some(&item.worktree_id));
        hook.attention = Some(item.clone());
        hook.pane = item.pane_id.as_deref().and_then(|p| Self::hook_pane(&inner, p));
        inner.hook_queue.push(hook);
        ok(item)
    }

    async fn checkpoint_create(self: &Arc<Self>, spec: CheckpointSpec) -> Result<Value, RpcError> {
        let message = spec.message.trim().to_string();
        if message.is_empty() {
            return Err(err(ErrorCode::BadRequest, "message is empty"));
        }
        let mut inner = self.lock();
        let pane = spec.pane_id.as_deref().and_then(|p| inner.panes.get(p)).map(|p| (p.row.id.clone(), p.row.worktree_id.clone()));
        let worktree_id = spec
            .worktree_id
            .clone()
            .or_else(|| pane.as_ref().map(|(_, w)| w.clone()))
            .ok_or_else(|| err(ErrorCode::BadRequest, "pane_id or worktree_id required"))?;
        if !inner.worktrees.contains_key(&worktree_id) {
            return Err(err(ErrorCode::NotFound, "worktree not found"));
        }
        let pane_id = pane.map(|(p, _)| p);
        let agent = pane_id.as_deref().and_then(|p| inner.agents.get(p)).cloned();
        let title = spec.title.map(|t| t.trim().to_string()).filter(|t| !t.is_empty());
        let item = AttentionItem {
            id: new_id(),
            worktree_id: worktree_id.clone(),
            pane_id: pane_id.clone(),
            level: AttentionLevel::Attention,
            message: title.clone().unwrap_or_else(|| message.clone()),
            created_at_ms: now_ms(),
            viewed_at_ms: None,
            kind: AttentionKind::Checkpoint,
            url: spec.url.map(|u| u.trim().to_string()).filter(|u| !u.is_empty()),
            agent_kind: agent.as_ref().map(|a| a.kind),
            resolved_at_ms: None,
        };
        Self::push_attention(&mut inner, item.clone());
        let mut ev = activity::event(CoreActivity::CheckpointCreated, Some(&worktree_id), item.message.clone());
        ev.pane_id = pane_id.clone();
        ev.agent_kind = item.agent_kind;
        ev.detail = title.is_some().then_some(message);
        ev.payload = json!({ "url": item.url });
        ev.attention_id = Some(item.id.clone());
        Self::record(&mut inner, ev);
        let mut hook = events::envelope(&inner, "checkpoint.created", Some(&worktree_id));
        hook.attention = Some(item.clone());
        hook.pane = pane_id.as_deref().and_then(|p| Self::hook_pane(&inner, p));
        hook.agent = agent.map(|a| HookAgent { kind: a.kind, state: a.state, session_ref: a.session_ref });
        inner.hook_queue.push(hook);
        ok(item)
    }

    async fn open_location(self: &Arc<Self>, path: PathBuf, line: Option<u32>, col: Option<u32>) -> Result<Value, RpcError> {
        if !path.is_absolute() {
            return Err(err(ErrorCode::BadRequest, "path must be absolute"));
        }
        if !path.exists() {
            return Err(err(ErrorCode::NotFound, format!("{} does not exist", path.display())));
        }
        let editor_command = self.lock().config.editor_command.clone();
        if let Some(message) = editor::open_location(&editor_command, &path, line, col) {
            Self::emit(&mut self.lock(), Event::Notice { level: NoticeLevel::Warning, message });
        }
        Ok(Value::Null)
    }

    async fn open_external(self: &Arc<Self>, worktree_id: Id, rel_path: String, target: ExternalTarget) -> Result<Value, RpcError> {
        let (root, editor) = {
            let inner = self.lock();
            let w = inner.worktrees.get(&worktree_id).ok_or_else(|| err(ErrorCode::NotFound, "worktree not found"))?;
            (w.path.clone(), inner.config.editor_command.clone())
        };
        let path = safe_join(&root, &rel_path).ok_or_else(|| err(ErrorCode::BadRequest, "path escapes worktree"))?;
        let argv: Vec<String> = match target {
            ExternalTarget::Finder => desktop::reveal(&path).ok_or_else(|| err(ErrorCode::Unsupported, "this machine has no file manager to show the file in"))?,
            ExternalTarget::Editor => {
                let mut argv: Vec<String> = editor.iter().map(|a| a.replace("{path}", &path.to_string_lossy())).collect();
                if !editor.iter().any(|a| a.contains("{path}")) {
                    argv.push(path.to_string_lossy().into_owned());
                }
                argv
            }
        };
        if argv.is_empty() {
            return Err(err(ErrorCode::BadRequest, "editor_command is empty"));
        }
        let launched = std::process::Command::new(&argv[0])
            .args(&argv[1..])
            .current_dir(&root)
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .spawn();
        match launched {
            Ok(_) => Ok(Value::Null),
            Err(e) if target == ExternalTarget::Editor => {
                let fallback = desktop::default_app(&path, false);
                let _ = std::process::Command::new(&fallback[0]).args(&fallback[1..]).spawn();
                let mut inner = self.lock();
                Self::emit(
                    &mut inner,
                    Event::Notice { level: NoticeLevel::Warning, message: format!("{} not found ({e}); opened with the default app instead", argv[0]) },
                );
                Ok(Value::Null)
            }
            Err(e) => Err(err(ErrorCode::Io, format!("{}: {e}", argv[0]))),
        }
    }

    async fn fs_list(self: &Arc<Self>, worktree_id: Id, rel_path: String) -> Result<Value, RpcError> {
        let root = self.lock().worktrees.get(&worktree_id).ok_or_else(|| err(ErrorCode::NotFound, "worktree not found"))?.path.clone();
        let dir = safe_join(&root, &rel_path).ok_or_else(|| err(ErrorCode::BadRequest, "path escapes worktree"))?;
        let mut entries: Vec<FsEntry> = std::fs::read_dir(&dir)
            .map_err(|e| err(ErrorCode::Io, e.to_string()))?
            .filter_map(|e| e.ok())
            .filter(|e| e.file_name() != ".git")
            .map(|e| {
                let meta = e.metadata().ok();
                let name = e.file_name().to_string_lossy().into_owned();
                let rel = if rel_path.is_empty() { name.clone() } else { format!("{}/{}", rel_path.trim_end_matches('/'), name) };
                let modified_ms = meta
                    .as_ref()
                    .and_then(|m| m.modified().ok())
                    .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                    .map_or(0, |d| d.as_millis() as u64);
                FsEntry { is_dir: meta.as_ref().is_some_and(|m| m.is_dir()), size: meta.map_or(0, |m| m.len()), modified_ms, name, rel_path: rel }
            })
            .collect();
        entries.sort_by_key(|a| (!a.is_dir, a.name.to_lowercase()));
        ok(entries)
    }

    fn worktree_path(&self, worktree_id: &str) -> Result<PathBuf, RpcError> {
        Ok(self.lock().worktrees.get(worktree_id).ok_or_else(|| err(ErrorCode::NotFound, "worktree not found"))?.path.clone())
    }

    async fn fs_recent(self: &Arc<Self>, worktree_id: Id, limit: Option<usize>) -> Result<Value, RpcError> {
        let root = self.lock().worktrees.get(&worktree_id).ok_or_else(|| err(ErrorCode::NotFound, "worktree not found"))?.path.clone();
        let files = git::files(&root).await.map_err(|e| err(ErrorCode::Io, e.to_string()))?;
        let limit = limit.unwrap_or(50);
        let entries = tokio::task::spawn_blocking(move || {
            let mut entries: Vec<FsEntry> = files
                .into_iter()
                .filter_map(|rel| {
                    let meta = std::fs::metadata(root.join(&rel)).ok().filter(|m| m.is_file())?;
                    let modified_ms = meta.modified().ok()?.duration_since(std::time::UNIX_EPOCH).ok()?.as_millis() as u64;
                    let name = rel.rsplit('/').next().unwrap_or(&rel).to_owned();
                    Some(FsEntry { is_dir: false, size: meta.len(), modified_ms, name, rel_path: rel })
                })
                .collect();
            entries.sort_by_key(|e| std::cmp::Reverse(e.modified_ms));
            entries.truncate(limit);
            entries
        })
        .await
        .map_err(|e| err(ErrorCode::Io, e.to_string()))?;
        ok(entries)
    }

    async fn notify(self: &Arc<Self>, pane_id: Option<Id>, worktree_id: Option<Id>, level: AttentionLevel, message: String) -> Result<Value, RpcError> {
        let message = message.trim().to_string();
        if message.is_empty() {
            return Err(err(ErrorCode::BadRequest, "message is empty"));
        }
        let mut inner = self.lock();
        let worktree_id = worktree_id
            .or_else(|| pane_id.as_ref().and_then(|p| inner.panes.get(p)).map(|p| p.row.worktree_id.clone()))
            .ok_or_else(|| err(ErrorCode::BadRequest, "pane_id or worktree_id required"))?;
        if !inner.worktrees.contains_key(&worktree_id) {
            return Err(err(ErrorCode::NotFound, "worktree not found"));
        }
        Self::add_attention(&mut inner, &worktree_id, pane_id.as_deref(), level, message);
        Ok(Value::Null)
    }

    async fn process_kill_tree(self: &Arc<Self>, pid: u32) -> Result<Value, RpcError> {
        let inner = self.lock();
        let owned = crate::monitor::classify_all(&inner).into_iter().any(|p| p.pid == pid && p.ownership == Ownership::Owned);
        if !owned {
            return Err(err(ErrorCode::Unsupported, format!("pid {pid} is not owned by a Tomo pane; refusing to kill it")));
        }
        procs::kill_tree(&inner.proc_rows, pid);
        Ok(Value::Null)
    }

    async fn agent_spawn(self: &Arc<Self>, spec: AgentSpawn) -> Result<Value, RpcError> {
        let mut inner = self.lock();
        let (worktree_id, cwd) = match (&spec.worktree_id, &spec.cwd, &spec.split_from) {
            (None, None, Some(from)) => {
                let p = inner.panes.get(from).ok_or_else(|| err(ErrorCode::NotFound, "pane not found"))?;
                (p.row.worktree_id.clone(), p.row.cwd.clone())
            }
            _ => Self::worktree_for_spawn(&inner.worktrees, spec.worktree_id.as_deref(), spec.cwd.as_deref())?,
        };
        let plan = providers::launch(&inner.config, spec.kind, spec.resume.as_deref(), &self.paths.integrations_dir, &spec.extra_args);
        let line = plan.line();
        let tab_id = if spec.new_tab { Some(Self::create_tab(&mut inner, &worktree_id, Some(spec.kind.label().to_string())).id) } else { spec.tab_id.clone() };
        let (tab_id, pane_id) = self.spawn_in_worktree(
            &mut inner,
            &worktree_id,
            cwd,
            SpawnSpec {
                tab_id: tab_id.as_deref(),
                split_from: spec.split_from.as_deref(),
                agent: Some((spec.kind, plan.session_ref, line)),
                ..SpawnSpec::default()
            },
        )?;
        ok(SpawnResult {
            pane: Self::pane_of(&inner, &pane_id)?,
            tab: Self::tab_view(&inner, &inner.tabs[&tab_id]),
            agent: inner.agents.get(&pane_id).cloned(),
        })
    }

    async fn pane_kill_tree(self: &Arc<Self>, pane_id: Id) -> Result<Value, RpcError> {
        let mut inner = self.lock();
        let pid = inner.panes.get(&pane_id).and_then(|p| p.pty.as_ref()).map(|p| p.pid).ok_or_else(|| err(ErrorCode::NotFound, "pane not live"))?;
        Self::set_stop_intent(&mut inner, &pane_id);
        Self::kill_descendants(&mut inner, pid);
        Ok(Value::Null)
    }

    /// A live pane with a Ghostty screen gets an exact paint and no nudge. The other cases keep the replay rules of
    /// docs/architecture.md, "Reattach": old frames of a full-screen program were drawn for other sizes.
    ///
    /// A `resume` that this session can serve gets only the bytes after its offset: the screen of the client is
    /// right up to that point, also for a full-screen program. A `resume` that it cannot serve gets a paint on a
    /// clean terminal.
    async fn pane_attach(self: &Arc<Self>, client_id: u64, pane_id: Id, resume: Option<Resume>) -> Result<Value, RpcError> {
        let mut inner = self.lock();
        Self::terminal_only(&inner, &pane_id)?;
        let pane = inner.panes.get_mut(&pane_id).ok_or_else(|| err(ErrorCode::NotFound, "pane not found"))?;
        let offset = pane.scrollback.end();
        let missed = resume.as_ref().filter(|r| r.session_id == self.session_id).and_then(|r| pane.scrollback.since(r.offset)).map(<[u8]>::to_vec);
        let resumed = missed.is_some();
        let (bytes, full_screen) = match missed {
            Some(missed) => (missed, false),
            None => {
                let live = pane.exit_code.is_none() && pane.pty.is_some();
                let painted = if live { pane.screen.as_mut().and_then(|s| s.paint()) } else { None };
                let full_screen = live && painted.is_none() && pane.scrollback.modes().alt_screen();
                let snapshot = painted.unwrap_or_else(|| pane.scrollback.attach_bytes(live));
                let clear: &[u8] = if resume.is_some() { CLEAR_BEFORE_REPAINT } else { b"" };
                ([clear, &snapshot].concat(), full_screen)
            }
        };
        let view = Self::pane_view(&inner, &pane_id);
        if let Some(c) = inner.clients.get_mut(&client_id) {
            c.attached.insert(pane_id.clone());
            if !(resumed && bytes.is_empty()) {
                send_output(std::iter::once(&*c), &pane_id, &bytes, offset);
            }
        }
        if full_screen {
            self.repaint(&mut inner, &pane_id);
        }
        ok(view)
    }

    /// Makes the program in a pane draw itself again: the terminal goes one row smaller, then back after a pause. A
    /// program learns of a size only when it changes, and it reads the size after the signal, so the pause matters.
    /// A resize that comes during the pause wins.
    fn repaint(self: &Arc<Self>, inner: &mut Inner, pane_id: &str) {
        let Some(pane) = inner.panes.get_mut(pane_id) else { return };
        let Some(pty) = pane.pty.clone() else { return };
        let (cols, rows) = (pane.row.cols.max(2), pane.row.rows.max(2));
        let other = if rows > 2 { rows - 1 } else { rows + 1 };
        if pty.resize(cols, other).is_err() {
            return;
        }
        pane.repaint_pending = true;
        let generation = pane.size_gen;
        let (daemon, pane_id) = (self.clone(), pane_id.to_string());
        self.rt.spawn(async move {
            tokio::time::sleep(REPAINT_PAUSE).await;
            let mut inner = daemon.lock();
            let Some(pane) = inner.panes.get_mut(&pane_id) else { return };
            if pane.size_gen == generation && pane.repaint_pending {
                let _ = pty.resize(cols, rows);
            }
            pane.repaint_pending = false;
        });
    }

    async fn pane_resize(self: &Arc<Self>, pane_id: Id, cols: u16, rows: u16) -> Result<Value, RpcError> {
        let mut inner = self.lock();
        Self::terminal_only(&inner, &pane_id)?;
        let pane = inner.panes.get_mut(&pane_id).ok_or_else(|| err(ErrorCode::NotFound, "pane not found"))?;
        let changed = pane.row.cols != cols || pane.row.rows != rows;
        if changed || pane.repaint_pending {
            pane.size_gen += 1;
            pane.repaint_pending = false;
            pane.row.cols = cols;
            pane.row.rows = rows;
            if let Some(pty) = &pane.pty {
                let _ = pty.resize(cols.max(2), rows.max(2));
            }
            if let Some(screen) = pane.screen.as_mut() {
                screen.resize(cols, rows);
            }
        }
        if changed {
            let row = pane.row.clone();
            let _ = inner.store.pane_upsert(&row);
        }
        Ok(Value::Null)
    }

    async fn pane_focus(self: &Arc<Self>, pane_id: Id) -> Result<Value, RpcError> {
        let mut inner = self.lock();
        let (tab_id, worktree_id) = {
            let p = inner.panes.get(&pane_id).ok_or_else(|| err(ErrorCode::NotFound, "pane not found"))?;
            (p.row.tab_id.clone(), p.row.worktree_id.clone())
        };
        let changed: Vec<TabRow> = inner
            .tabs
            .values_mut()
            .filter(|t| t.worktree_id == worktree_id)
            .filter_map(|t| {
                let active = t.id == tab_id;
                let next_pane = if active { Some(pane_id.clone()) } else { t.active_pane_id.clone() };
                if t.is_active == active && t.active_pane_id == next_pane {
                    return None;
                }
                t.is_active = active;
                t.active_pane_id = next_pane;
                Some(t.clone())
            })
            .collect();
        for t in &changed {
            let _ = inner.store.tab_upsert(t);
        }
        for id in inner.store.attention_view_pane(&pane_id, now_ms()).unwrap_or_default() {
            Self::emit(&mut inner, Event::AttentionViewed { id });
        }
        if !changed.is_empty() {
            Self::emit_tabs(&mut inner, &worktree_id);
        }
        Self::emit(&mut inner, Event::FocusRequest { worktree_id, tab_id, pane_id });
        Ok(Value::Null)
    }

    async fn pane_close(self: &Arc<Self>, pane_id: Id, force: bool) -> Result<Value, RpcError> {
        let mut inner = self.lock();
        let worktree_id = inner.panes.get(&pane_id).ok_or_else(|| err(ErrorCode::NotFound, "pane not found"))?.row.worktree_id.clone();
        if !force && Self::pane_has_children(&inner, &pane_id) {
            return Err(err(ErrorCode::Conflict, "pane has running processes"));
        }
        reopen::remember_if_last(&mut inner, &pane_id);
        Self::set_stop_intent(&mut inner, &pane_id);
        self.persist_scrollback(&inner, &pane_id);
        Self::remove_pane(&mut inner, &pane_id);
        Self::emit_tabs(&mut inner, &worktree_id);
        Ok(Value::Null)
    }

    async fn layout_resize(self: &Arc<Self>, tab_id: Id, split_id: Id, ratio: f64) -> Result<Value, RpcError> {
        let mut inner = self.lock();
        let tab = inner.tabs.get_mut(&tab_id).ok_or_else(|| err(ErrorCode::NotFound, "tab not found"))?;
        tab.layout = layout::resize(&tab.layout, &split_id, ratio);
        let tab = tab.clone();
        inner.store.tab_upsert(&tab).map_err(internal)?;
        Self::emit_tabs(&mut inner, &tab.worktree_id);
        Ok(Value::Null)
    }

    async fn tab_activate(self: &Arc<Self>, tab_id: Id) -> Result<Value, RpcError> {
        Self::activate_tab(&mut self.lock(), &tab_id)?;
        Ok(Value::Null)
    }

    pub(crate) fn activate_tab(inner: &mut Inner, tab_id: &str) -> Result<(), RpcError> {
        let worktree_id = inner.tabs.get(tab_id).ok_or_else(|| err(ErrorCode::NotFound, "tab not found"))?.worktree_id.clone();
        let changed: Vec<TabRow> = inner
            .tabs
            .values_mut()
            .filter(|t| t.worktree_id == worktree_id && t.is_active != (t.id == tab_id))
            .map(|t| {
                t.is_active = t.id == tab_id;
                t.clone()
            })
            .collect();
        for t in &changed {
            let _ = inner.store.tab_upsert(t);
        }
        if !changed.is_empty() {
            Self::emit_tabs(inner, &worktree_id);
        }
        Ok(())
    }

    async fn tab_close(self: &Arc<Self>, tab_id: Id, force: bool) -> Result<Value, RpcError> {
        let mut inner = self.lock();
        let tab = inner.tabs.get(&tab_id).ok_or_else(|| err(ErrorCode::NotFound, "tab not found"))?.clone();
        let panes = layout::pane_ids(&tab.layout);
        if !force && panes.iter().any(|p| Self::pane_has_children(&inner, p)) {
            return Err(err(ErrorCode::Conflict, "tab has running processes"));
        }
        reopen::remember(&mut inner, &tab);
        for p in &panes {
            Self::set_stop_intent(&mut inner, p);
            self.persist_scrollback(&inner, p);
            Self::remove_pane(&mut inner, p);
        }
        inner.tabs.remove(&tab_id);
        let _ = inner.store.tab_delete(&tab_id);
        if tab.is_active {
            Self::activate_recent_tab(&mut inner, &tab.worktree_id);
        }
        Self::emit_tabs(&mut inner, &tab.worktree_id);
        Ok(Value::Null)
    }

    async fn tab_create(self: &Arc<Self>, worktree_id: Id, title: Option<String>) -> Result<Value, RpcError> {
        let mut inner = self.lock();
        let cwd = inner.worktrees.get(&worktree_id).ok_or_else(|| err(ErrorCode::NotFound, "worktree not found"))?.path.clone();
        let tab = Self::create_tab(&mut inner, &worktree_id, title);
        for t in inner.tabs.values().filter(|t| t.worktree_id == worktree_id && t.id != tab.id).cloned().collect::<Vec<_>>() {
            let _ = inner.store.tab_upsert(&t);
        }
        self.spawn_in_worktree(&mut inner, &worktree_id, cwd, SpawnSpec { tab_id: Some(&tab.id), ..SpawnSpec::default() })?;
        ok(Self::tab_view(&inner, &inner.tabs[&tab.id]))
    }

    async fn metadata_set(self: &Arc<Self>, worktree_id: Id, patch: MetadataPatch) -> Result<Value, RpcError> {
        let mut inner = self.lock();
        let w = inner.worktrees.get(&worktree_id).ok_or_else(|| err(ErrorCode::NotFound, "worktree not found"))?;
        let next = normalized_metadata(patch.apply(&w.metadata));
        Self::write_metadata(&mut inner, &worktree_id, next.clone())?;
        ok(next)
    }

    /// Saves the metadata, and tells hooks, activity, and clients when it changed.
    pub fn write_metadata(inner: &mut Inner, worktree_id: &str, next: WorktreeMetadata) -> Result<(), RpcError> {
        let w = inner.worktrees.get(worktree_id).ok_or_else(|| err(ErrorCode::NotFound, "worktree not found"))?;
        let previous_tags = w.metadata.tags.clone();
        let row = Self::meta_row_of(inner, w, next.clone());
        inner.store.meta_upsert(&row).map_err(internal)?;
        inner.worktrees.get_mut(worktree_id).unwrap().metadata = next.clone();
        if let Some(title) = tags_change_title(&previous_tags, &next.tags) {
            let mut ev = events::envelope(inner, "worktree.tags_changed", Some(worktree_id));
            ev.previous_tags = previous_tags.clone();
            inner.hook_queue.push(ev);
            let mut ev = activity::event(CoreActivity::TagsChanged, Some(worktree_id), title);
            ev.detail = Some(Self::worktree_name(inner, worktree_id));
            ev.payload = json!({ "tags": next.tags, "previous_tags": previous_tags });
            Self::record(inner, ev);
        }
        Self::emit(inner, Event::MetadataChanged { worktree_id: worktree_id.to_string(), metadata: next });
        let worktrees = Self::worktree_views(inner);
        Self::emit(inner, Event::WorktreesChanged { worktrees });
        Ok(())
    }

    async fn worktree_open(self: &Arc<Self>, worktree_id: Id) -> Result<Value, RpcError> {
        let needs_pane = {
            let inner = self.lock();
            if !inner.worktrees.contains_key(&worktree_id) {
                return Err(err(ErrorCode::NotFound, "worktree not found"));
            }
            !inner.tabs.values().any(|t| t.worktree_id == worktree_id)
        };
        let mut inner = self.lock();
        if needs_pane {
            let cwd = inner.worktrees[&worktree_id].path.clone();
            self.spawn_in_worktree(&mut inner, &worktree_id, cwd, SpawnSpec::default())?;
        }
        let w = Self::worktree_view(&inner, &inner.worktrees[&worktree_id]);
        let tabs = Self::tabs_of(&inner, &worktree_id);
        let handle = self.clone();
        let id = worktree_id.clone();
        tokio::spawn(async move {
            handle.refresh_git(&id).await;
        });
        ok(WorktreeOpened { worktree: w, tabs })
    }

    async fn space_create(self: &Arc<Self>, name: Option<String>, folder: Option<PathBuf>) -> Result<Value, RpcError> {
        let name = name.map(|n| n.trim().to_string()).filter(|n| !n.is_empty());
        let folder = match folder {
            Some(f) => config::expand_tilde(&f),
            None => dirs::home_dir().ok_or_else(|| err(ErrorCode::Internal, "no home folder"))?,
        };
        if !folder.is_dir() {
            return Err(err(ErrorCode::BadRequest, format!("{} is not a folder", folder.display())));
        }
        let path = canonical(&folder);
        let id = new_id();
        let row = MetaRow {
            id: id.clone(),
            repo_id: crate::spaces::LOOSE.to_string(),
            path: path.clone(),
            gitdir: None,
            metadata: WorktreeMetadata { display_name: name.clone(), ..WorktreeMetadata::default() },
            last_active_ms: Some(now_ms()),
            first_seen_ms: Some(now_ms()),
            archived_at_ms: None,
            archived_branch: None,
            infra_name: Some(crate::identity::infra_name(None, name.as_deref().unwrap_or_else(|| path.file_name().and_then(|n| n.to_str()).unwrap_or("space")), &id)),
        };
        self.lock().store.meta_upsert(&row).map_err(internal)?;
        self.discover(Summaries::Cached).await.map_err(internal)?;
        let inner = self.lock();
        let w = inner.worktrees.get(&id).ok_or_else(|| err(ErrorCode::Internal, "the new space is missing"))?;
        ok(Self::worktree_view(&inner, w))
    }

    /// Resumes an agent session in a new tab of the space that holds its folder, or of a new loose space there.
    async fn space_import(self: &Arc<Self>, kind: AgentKind, session_id: String, folder: PathBuf) -> Result<Value, RpcError> {
        crate::features::import::check_session_id(&session_id)?;
        let session_id = session_id.trim().to_string();
        let folder = config::expand_tilde(&folder);
        if !folder.is_dir() {
            return Err(err(ErrorCode::BadRequest, format!("{} is not a folder", folder.display())));
        }
        let refs = match dirs::home_dir() {
            Some(home) => {
                let id = session_id.clone();
                tokio::task::spawn_blocking(move || providers::session_refs(&home, kind, &id)).await.map_err(|e| err(ErrorCode::Internal, e.to_string()))?
            }
            None => vec![session_id.clone()],
        };
        let existing = {
            let inner = self.lock();
            if crate::features::import::runs(&crate::features::import::live_sessions(&inner), &refs) {
                return Err(err(ErrorCode::Conflict, "a pane runs this session already"));
            }
            crate::features::import::covering(&crate::features::import::spaces(&inner), &canonical(&folder))
        };
        let (worktree_id, created) = match existing {
            Some(id) => (id, false),
            None => {
                let made: Worktree = serde_json::from_value(self.space_create(None, Some(folder.clone())).await?).map_err(|e| internal(e.into()))?;
                (made.id, true)
            }
        };
        let spec = AgentSpawn {
            kind,
            worktree_id: Some(worktree_id.clone()),
            cwd: Some(folder),
            tab_id: None,
            split_from: None,
            resume: Some(session_id),
            new_tab: true,
            extra_args: vec![],
        };
        let spawn: SpawnResult = serde_json::from_value(self.agent_spawn(spec).await?).map_err(|e| internal(e.into()))?;
        let inner = self.lock();
        let w = inner.worktrees.get(&worktree_id).ok_or_else(|| err(ErrorCode::NotFound, "the space is gone"))?;
        ok(SpaceImported { worktree: Self::worktree_view(&inner, w), created, spawn })
    }

    fn space_close(self: &Arc<Self>, worktree_id: &str) -> Result<Value, RpcError> {
        let mut inner = self.lock();
        if !inner.worktrees.contains_key(worktree_id) {
            return Err(err(ErrorCode::NotFound, "space not found"));
        }
        Self::close_worktree_panes(&mut inner, worktree_id);
        Self::emit_tabs(&mut inner, worktree_id);
        let worktrees = Self::worktree_views(&inner);
        Self::emit(&mut inner, Event::WorktreesChanged { worktrees });
        Ok(Value::Null)
    }

    async fn worktree_create(self: &Arc<Self>, spec: WorktreeCreate) -> Result<Value, RpcError> {
        let (repo_path, parent_dir, branch_prefix, name) = {
            let inner = self.lock();
            let repo = inner.repos.iter().find(|r| r.id == spec.repo_id).ok_or_else(|| err(ErrorCode::NotFound, "repo not found"))?;
            let name = match (&spec.path, self.seams.worktree_namer) {
                (None, Some(namer)) => namer(&inner.store, &spec)?,
                _ => None,
            };
            (repo.path.clone(), inner.config.worktree_parent_dir.clone(), inner.config.branch_prefix.clone(), name)
        };
        if spec.path.is_none() && name.is_none() && spec.branch.trim().is_empty() {
            return Err(err(ErrorCode::BadRequest, "give a branch or a path; no addon names worktrees"));
        }
        let parent = config::worktree_parent(parent_dir.as_deref(), &repo_path);
        let path = match (&spec.path, &name) {
            (Some(p), _) => config::expand_tilde(p),
            (None, Some(name)) => parent.join(name),
            (None, None) => parent.join(spec.branch.replace('/', "-")),
        };
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir).map_err(|e| err(ErrorCode::Io, format!("{}: {e}", dir.display())))?;
        }
        let wanted = spec.branch.trim();
        let dir_name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        let branch = match wanted.is_empty() {
            true => config::default_branch(&branch_prefix, &dir_name),
            false => wanted.to_string(),
        };
        let starts_from_main = spec.start_ref.is_none() && (spec.new_branch || wanted.is_empty());
        if starts_from_main && crate::sync::due(&self.lock(), &spec.repo_id, crate::sync::EVERY_MS, now_ms()) {
            crate::sync::sync_repo(self, &spec.repo_id).await;
        }
        git::worktree_add(&repo_path, &path, &branch, spec.new_branch || wanted.is_empty(), spec.start_ref.as_deref())
            .await
            .map_err(|e| err(ErrorCode::Git, e.to_string()))?;
        // Only the new worktree changed, so the other worktrees keep their git summaries; a status of each one
        // took seconds. The new worktree's summary follows in the background.
        self.discover(Summaries::Cached).await.map_err(internal)?;
        let id = path_id(&canonical(&path));
        let summary_of = self.clone();
        let summary_id = id.clone();
        tokio::spawn(async move {
            summary_of.refresh_git(&summary_id).await;
        });
        let mut inner = self.lock();
        let created = CreatedWorktree { id: id.clone(), repo_id: spec.repo_id.clone(), name };
        for seam in &self.seams.worktree_created {
            seam(&mut inner, &created)?;
        }
        if let (Some(patch), Some(w)) = (&spec.metadata, inner.worktrees.get(&id)) {
            let metadata = normalized_metadata(patch.apply(&w.metadata));
            let row = Self::meta_row_of(&inner, w, metadata.clone());
            inner.store.meta_upsert(&row).map_err(internal)?;
            if let Some(w) = inner.worktrees.get_mut(&id) {
                w.metadata = metadata;
            }
        }
        let ev = events::envelope(&inner, "worktree.created", Some(&id));
        inner.hook_queue.push(ev);
        inner
            .worktrees
            .get(&id)
            .map(|w| Self::worktree_view(&inner, w))
            .ok_or_else(|| err(ErrorCode::Internal, "worktree created but not discovered"))
            .and_then(ok)
    }

    async fn repo_remove(self: &Arc<Self>, repo_id: Id) -> Result<Value, RpcError> {
        {
            let mut inner = self.lock();
            inner.store.repo_remove(&repo_id).map_err(internal)?;
            let orphaned: Vec<Id> = inner.worktrees.values().filter(|w| w.repo_id == repo_id).map(|w| w.id.clone()).collect();
            for id in orphaned {
                let has_runtime = inner.tabs.values().any(|t| t.worktree_id == id);
                if !has_runtime {
                    inner.worktrees.remove(&id);
                }
            }
        }
        self.discover(Summaries::All).await.map_err(internal)?;
        Ok(Value::Null)
    }

    async fn pane_zoom(self: &Arc<Self>, pane_id: Option<Id>, tab_id: Option<Id>) -> Result<Value, RpcError> {
        let mut inner = self.lock();
        let tab_id = match (&pane_id, tab_id) {
            (Some(p), _) => inner.panes.get(p).map(|x| x.row.tab_id.clone()).ok_or_else(|| err(ErrorCode::NotFound, "pane not found"))?,
            (None, Some(t)) => t,
            (None, None) => return Err(err(ErrorCode::BadRequest, "pane_id or tab_id required")),
        };
        Self::emit(&mut inner, Event::ZoomRequest { tab_id, pane_id });
        Ok(Value::Null)
    }

    async fn pane_swap(self: &Arc<Self>, pane_a: Id, pane_b: Id) -> Result<Value, RpcError> {
        let mut inner = self.lock();
        let tab_id = inner.panes.get(&pane_a).map(|p| p.row.tab_id.clone()).ok_or_else(|| err(ErrorCode::NotFound, "pane not found"))?;
        if inner.panes.get(&pane_b).map(|p| &p.row.tab_id) != Some(&tab_id) {
            return Err(err(ErrorCode::BadRequest, "panes must be in the same tab"));
        }
        let tab = inner.tabs.get_mut(&tab_id).ok_or_else(|| err(ErrorCode::NotFound, "tab not found"))?;
        tab.layout = layout::swap(&tab.layout, &pane_a, &pane_b);
        let tab = tab.clone();
        inner.store.tab_upsert(&tab).map_err(internal)?;
        Self::emit_tabs(&mut inner, &tab.worktree_id);
        ok(Self::tab_view(&inner, &tab))
    }

    async fn layout_rotate(self: &Arc<Self>, tab_id: Id, split_id: Option<Id>) -> Result<Value, RpcError> {
        let mut inner = self.lock();
        let tab = inner.tabs.get_mut(&tab_id).ok_or_else(|| err(ErrorCode::NotFound, "tab not found"))?;
        let target = split_id
            .or_else(|| tab.active_pane_id.as_deref().and_then(|p| layout::split_of(&tab.layout, p)))
            .ok_or_else(|| err(ErrorCode::BadRequest, "tab has no split to rotate"))?;
        tab.layout = layout::rotate(&tab.layout, &target);
        let tab = tab.clone();
        inner.store.tab_upsert(&tab).map_err(internal)?;
        Self::emit_tabs(&mut inner, &tab.worktree_id);
        ok(Self::tab_view(&inner, &tab))
    }

    pub async fn handle(self: &Arc<Self>, client_id: u64, call: Call) -> Result<Value, RpcError> {
        let result = self.handle_inner(client_id, call).await;
        self.flush_hooks();
        result
    }

    /// A call that changed something, as an insights event. A CLI call from an agent's pane counts as the agent's.
    pub(crate) fn record_call(&self, client_id: u64, name: String) {
        let inner = self.lock();
        let Some(client) = inner.clients.get(&client_id) else { return };
        let agent = client.pane.as_ref().is_some_and(|p| inner.agents.get(p).is_some_and(|a| a.state != AgentState::Exited));
        let source = if agent { "agent" } else { client.source.name() };
        let event = tomo_proto::InsightEvent { at_ms: now_ms(), name, source: source.into(), props: Default::default() };
        if let Err(e) = inner.store.insights_add(&[event], now_ms()) {
            tracing::warn!("record insights event: {e}");
        }
    }

    async fn handle_inner(self: &Arc<Self>, client_id: u64, call: Call) -> Result<Value, RpcError> {
        match call {
            Call::Hello { protocol, client, features } => {
                if protocol != PROTOCOL_VERSION {
                    return Err(err(ErrorCode::Unsupported, format!("protocol {protocol} unsupported; daemon speaks {PROTOCOL_VERSION}")));
                }
                tracing::info!("client {client_id} hello from {client}");
                let features = crate::machines::agreed_features(&features);
                if let Some(c) = self.lock().clients.get_mut(&client_id) {
                    (c.source, c.pane) = client_identity(&client);
                    c.peer_host = (c.source == Source::Peer).then(|| hello_host(&client)).flatten();
                    c.packing = crate::machines::packing(&features);
                    if let Some(packing) = c.packing {
                        let _ = c.tx.send(Out::Packing(packing));
                    }
                }
                ok(Hello {
                    protocol: PROTOCOL_VERSION,
                    version: VERSION.into(),
                    daemon_pid: std::process::id(),
                    session_id: self.session_id.clone(),
                    machine_id: Some(self.machine_id.clone()),
                    machine_name: Some(crate::machines::host_name()),
                    features,
                })
            }
            Call::Status => {
                let inner = self.lock();
                ok(self.status(&inner))
            }
            Call::Subscribe => ok(self.subscribe(client_id)?),
            Call::ClientVisible { visible } => {
                let shown_again = {
                    let mut inner = self.lock();
                    let was = inner.watched();
                    if let Some(c) = inner.clients.get_mut(&client_id) {
                        c.hidden = !visible;
                    }
                    !was && inner.watched()
                };
                if shown_again {
                    crate::monitor::catch_up(self.clone());
                }
                Ok(Value::Null)
            }
            Call::ConfigGet => {
                let cfg = config::load(&self.paths.config).map_err(internal)?;
                self.lock().config = cfg.clone();
                ok(cfg)
            }
            Call::DaemonStop => {
                self.stop.notify_one();
                Ok(Value::Null)
            }
            Call::DaemonStopKillPanes => {
                self.kill_panes_on_stop.store(true, std::sync::atomic::Ordering::SeqCst);
                self.stop.notify_one();
                Ok(Value::Null)
            }
            Call::IntegrationsInstall => {
                providers::install(&self.tomo_bin).map_err(internal)?;
                ok(providers::installed())
            }
            Call::IntegrationsStatus => {
                let config = self.lock().config.clone();
                let list = tokio::task::spawn_blocking(move || providers::status(&config)).await.map_err(|e| internal(e.into()))?;
                let mut inner = self.lock();
                providers::record_health(&mut inner, &list);
                ok(list)
            }
            Call::ConfigCheck => {
                let (cfg, parse_issues) = config::load_checked(&self.paths.config).map_err(internal)?;
                ok([parse_issues, config::check(&cfg, &self.seams.hook_events)].concat())
            }
            Call::ConfigSet { key, value } => ok(crate::settings::set(self, &key, &value)?),
            Call::ConfigOpen => crate::settings::open(self).map(|_| Value::Null),
            Call::ThemeList => ok(crate::themes::list(&crate::config::themes_dir(&self.paths.config))),
            Call::ThemesOpen => crate::settings::open_path(self, &crate::config::themes_dir(&self.paths.config)).map(|_| Value::Null),
            Call::HookLog { limit } => ok(events::read_log(&self.paths.hook_log, limit.unwrap_or(50))),
            Call::LayoutEqualize { tab_id } => {
                let mut inner = self.lock();
                let tab = inner.tabs.get_mut(&tab_id).ok_or_else(|| err(ErrorCode::NotFound, "tab not found"))?;
                tab.layout = layout::equalize(&tab.layout);
                let tab = tab.clone();
                inner.store.tab_upsert(&tab).map_err(internal)?;
                Self::emit_tabs(&mut inner, &tab.worktree_id);
                ok(Self::tab_view(&inner, &tab))
            }
            Call::LayoutRotate { tab_id, split_id } => self.layout_rotate(tab_id, split_id).await,
            Call::PaneSwap { pane_a, pane_b } => self.pane_swap(pane_a, pane_b).await,
            Call::PaneZoom { pane_id, tab_id } => self.pane_zoom(pane_id, tab_id).await,
            Call::RepoList => ok(Self::repo_views(&self.lock())),
            Call::RepoAdd { path } => {
                let top = git::toplevel(&config::expand_tilde(&path)).await.map_err(|e| err(ErrorCode::Git, e.to_string()))?;
                let top = canonical(&top);
                let id = path_id(&top);
                self.lock().store.repo_add(&id, &top, now_ms()).map_err(internal)?;
                self.discover(Summaries::All).await.map_err(internal)?;
                ok(repo_view(id, top).await)
            }
            Call::RepoRemove { repo_id } => self.repo_remove(repo_id).await,
            Call::RepoSync { repo_id } => ok(crate::sync::sync_repo(self, &repo_id).await),
            Call::RepoClone { url, dest } => {
                let dest = config::expand_tilde(&dest);
                git::clone(&url, &dest).await.map_err(|e| err(ErrorCode::Git, e.to_string()))?;
                let id = path_id(&canonical(&dest));
                self.lock().store.repo_add(&id, &canonical(&dest), now_ms()).map_err(internal)?;
                self.discover(Summaries::All).await.map_err(internal)?;
                ok(repo_view(id, canonical(&dest)).await)
            }

            Call::WorktreeList => ok(Self::worktree_views(&self.lock())),
            Call::WorktreeRefresh => {
                self.discover(Summaries::All).await.map_err(internal)?;
                ok(Self::worktree_views(&self.lock()))
            }
            Call::WorktreeCreate(spec) => self.worktree_create(spec).await,
            Call::WorktreeArchive { worktree_id, checkpoint } => self.archive_worktree(&worktree_id, checkpoint).await,
            Call::WorktreeRestore { worktree_id } => self.restore_worktree(&worktree_id).await,
            Call::WorktreeOpen { worktree_id } => self.worktree_open(worktree_id).await,
            Call::SpaceCreate { name, folder } => self.space_create(name, folder).await,
            Call::SpaceClose { worktree_id } => self.space_close(&worktree_id),
            Call::WorktreeResolve { path } => {
                let inner = self.lock();
                let id = Self::resolve_worktree(&inner.worktrees, &path)
                    .ok_or_else(|| err(ErrorCode::NotFound, format!("{} is not inside a known worktree", path.display())))?;
                ok(Self::worktree_view(&inner, &inner.worktrees[&id]))
            }
            Call::MetadataGet { worktree_id } => {
                let inner = self.lock();
                inner.worktrees.get(&worktree_id).map(|w| w.metadata.clone()).ok_or_else(|| err(ErrorCode::NotFound, "worktree not found")).and_then(ok)
            }
            Call::MetadataSet { worktree_id, patch } => self.metadata_set(worktree_id, patch).await,
            Call::TabCreate { worktree_id, title } => self.tab_create(worktree_id, title).await,
            Call::TabClose { tab_id, force } => self.tab_close(tab_id, force).await,
            Call::TabRename { tab_id, title } => {
                let mut inner = self.lock();
                let tab = inner.tabs.get_mut(&tab_id).ok_or_else(|| err(ErrorCode::NotFound, "tab not found"))?;
                tab.title = title;
                let tab = tab.clone();
                inner.store.tab_upsert(&tab).map_err(internal)?;
                Self::emit_tabs(&mut inner, &tab.worktree_id);
                ok(Self::tab_view(&inner, &tab))
            }
            Call::TabPin { tab_id, pinned } => {
                let mut inner = self.lock();
                let worktree_id = crate::moves::pin_tab(&mut inner, &tab_id, pinned)?;
                Self::emit_tabs(&mut inner, &worktree_id);
                ok(Self::tab_view(&inner, &inner.tabs[&tab_id]))
            }
            Call::TabReopen { worktree_id } => {
                let mut inner = self.lock();
                if !inner.worktrees.get(&worktree_id).is_some_and(|w| w.exists) {
                    return Err(err(ErrorCode::NotFound, "worktree not found"));
                }
                let tab_id = self.reopen_tab(&mut inner, &worktree_id).map_err(internal)?.ok_or_else(|| err(ErrorCode::NotFound, "no closed tab to reopen"))?;
                ok(Self::tab_view(&inner, &inner.tabs[&tab_id]))
            }
            Call::TabMove { tab_id, position } => {
                let mut inner = self.lock();
                let worktree_id = crate::moves::move_tab(&mut inner, &tab_id, position)?;
                Self::emit_tabs(&mut inner, &worktree_id);
                ok(Self::tabs_of(&inner, &worktree_id))
            }
            Call::PaneMove { pane_id, target_pane_id, tab_id, place } => {
                let mut inner = self.lock();
                let moved = crate::moves::move_pane(&mut inner, &pane_id, target_pane_id.as_deref(), tab_id.as_deref(), place)?;
                Self::emit_tabs(&mut inner, &moved.worktree_id);
                for p in &moved.panes {
                    Self::emit_pane(&mut inner, p);
                }
                ok(Self::tabs_of(&inner, &moved.worktree_id))
            }
            Call::PaneScreen { pane_id } => {
                let inner = self.lock();
                let pane = inner.panes.get(&pane_id).ok_or_else(|| err(ErrorCode::NotFound, "pane not found"))?;
                ok(pane.screen.as_ref().map(|s| s.rows()).unwrap_or_default())
            }
            Call::PaneTail { pane_id, lines } => {
                let inner = self.lock();
                let pane = inner.panes.get(&pane_id).ok_or_else(|| err(ErrorCode::NotFound, "pane not found"))?;
                ok(pane.scrollback.plain_tail(lines.unwrap_or(8).clamp(1, 200) as usize))
            }
            Call::TabActivate { tab_id } => self.tab_activate(tab_id).await,
            Call::LayoutResize { tab_id, split_id, ratio } => self.layout_resize(tab_id, split_id, ratio).await,
            Call::PaneList { worktree_id } => ok(Self::pane_views(&self.lock(), worktree_id.as_deref())),
            Call::PaneCreate(spec) => {
                let mut inner = self.lock();
                let (worktree_id, cwd) = Self::worktree_for_spawn(&inner.worktrees, spec.worktree_id.as_deref(), spec.cwd.as_deref())?;
                let (tab_id, pane_id) = self.spawn_in_worktree(
                    &mut inner,
                    &worktree_id,
                    cwd,
                    SpawnSpec { command: spec.command.as_deref(), title: spec.title, ..SpawnSpec::default() },
                )?;
                ok(Self::pane_result(&inner, &pane_id, &tab_id)?)
            }
            Call::PaneSplit { pane_id, direction, command } => {
                let mut inner = self.lock();
                let (worktree_id, cwd) = {
                    let p = inner.panes.get(&pane_id).ok_or_else(|| err(ErrorCode::NotFound, "pane not found"))?;
                    (p.row.worktree_id.clone(), p.row.cwd.clone())
                };
                let (tab_id, new_id) = self.spawn_in_worktree(
                    &mut inner,
                    &worktree_id,
                    cwd,
                    SpawnSpec { split_from: Some(&pane_id), direction, command: command.as_deref(), ..SpawnSpec::default() },
                )?;
                ok(Self::pane_result(&inner, &new_id, &tab_id)?)
            }
            Call::PaneClose { pane_id, force } => self.pane_close(pane_id, force).await,
            Call::PaneFocus { pane_id } => self.pane_focus(pane_id).await,
            Call::AgentSeen { pane_id } => {
                let mut inner = self.lock();
                Self::agent_seen(&mut inner, &pane_id);
                Ok(Value::Null)
            }
            Call::PaneRename { pane_id, title } => {
                let mut inner = self.lock();
                let pane = inner.panes.get_mut(&pane_id).ok_or_else(|| err(ErrorCode::NotFound, "pane not found"))?;
                pane.row.user_title = title.filter(|t| !t.trim().is_empty());
                let row = pane.row.clone();
                inner.store.pane_upsert(&row).map_err(internal)?;
                Self::emit_pane(&mut inner, &pane_id);
                Ok(Value::Null)
            }
            Call::PaneSend { pane_id, data_base64 } => {
                let data = B64.decode(data_base64).map_err(|e| err(ErrorCode::BadRequest, e.to_string()))?;
                let mut inner = self.lock();
                Self::terminal_only(&inner, &pane_id)?;
                crate::sleep::send_input(self, &mut inner, &pane_id, &data)?;
                Ok(Value::Null)
            }
            Call::PaneSleep { pane_id } => {
                let mut inner = self.lock();
                Self::terminal_only(&inner, &pane_id)?;
                crate::sleep::sleep_now(self, &mut inner, &pane_id)?;
                Ok(Value::Null)
            }
            Call::PaneWake { pane_id } => {
                let mut inner = self.lock();
                Self::terminal_only(&inner, &pane_id)?;
                crate::sleep::wake(self, &mut inner, &pane_id)?;
                Ok(Value::Null)
            }
            Call::PaneKeepAwake { pane_id, keep } => {
                let mut inner = self.lock();
                let pane = inner.panes.get_mut(&pane_id).ok_or_else(|| err(ErrorCode::NotFound, "pane not found"))?;
                pane.row.keep_awake = keep;
                let row = pane.row.clone();
                inner.store.pane_upsert(&row).map_err(internal)?;
                Self::emit_pane(&mut inner, &pane_id);
                Ok(Value::Null)
            }
            Call::PaneSnapshot { pane_id } => ok(crate::sleep::read_snapshot(self, &pane_id)?),
            Call::PaneResize { pane_id, cols, rows } => self.pane_resize(pane_id, cols, rows).await,
            Call::PaneAttach { pane_id, resume } => self.pane_attach(client_id, pane_id, resume).await,
            Call::PaneDetach { pane_id } => {
                if let Some(c) = self.lock().clients.get_mut(&client_id) {
                    c.attached.remove(&pane_id);
                }
                Ok(Value::Null)
            }
            Call::PaneKillTree { pane_id } => self.pane_kill_tree(pane_id).await,
            Call::AgentList { worktree_id } => {
                let inner = self.lock();
                let mut agents: Vec<AgentPresence> =
                    inner.agents.values().filter(|a| worktree_id.as_deref().is_none_or(|w| a.worktree_id == w)).cloned().collect();
                agents.sort_by(|a, b| (&a.worktree_id, &a.pane_id).cmp(&(&b.worktree_id, &b.pane_id)));
                ok(agents)
            }
            Call::AgentSpawn(spec) => self.agent_spawn(spec).await,
            Call::AgentHook { kind, pane_id, payload, at_ms } => {
                let outcome = providers::hook_outcome(kind, &payload);
                let mut inner = self.lock();
                if !inner.panes.contains_key(&pane_id) || !crate::sleep::hook_counts(&inner, &pane_id, at_ms) {
                    return Ok(Value::Null);
                }
                if providers::provider(kind).hooks_need_process && !Self::pane_runs(&inner, &pane_id, kind) {
                    crate::monitor::refresh_rows(&mut inner);
                    if !Self::pane_runs(&inner, &pane_id, kind) {
                        return Ok(Value::Null);
                    }
                }
                let busy = inner.agents.get(&pane_id).is_some_and(|a| matches!(a.state, AgentState::Working | AgentState::Waiting));
                let state = outcome.state.filter(|_| !outcome.only_if_busy || busy);
                Self::apply_report(
                    &mut inner,
                    &AgentReport { pane_id: pane_id.clone(), kind, state, session_ref: outcome.session_ref, authority: Authority::Lifecycle, at_ms },
                    None,
                    outcome.question.as_deref(),
                    outcome.activity.as_deref(),
                );
                Self::apply_subagents(&mut inner, &pane_id, outcome.subagent.as_ref(), at_ms);
                crate::sleep::woke(self, &mut inner, &pane_id);
                Ok(Value::Null)
            }
            Call::AgentReport(report) => {
                let mut inner = self.lock();
                if !inner.panes.contains_key(&report.pane_id) {
                    return Err(err(ErrorCode::NotFound, "pane not found"));
                }
                Self::apply_report(&mut inner, &report, None, None, None);
                ok(inner.agents.get(&report.pane_id).cloned())
            }

            Call::Ps { worktree_id } => {
                let mut inner = self.lock();
                if now_ms().saturating_sub(inner.proc_rows_at_ms) > 1500 {
                    crate::monitor::poll_once(self, &mut inner, true);
                }
                let infos = crate::monitor::classify_all(&inner);
                ok(infos.into_iter().filter(|p| worktree_id.as_deref().is_none_or(|w| p.worktree_id.as_deref() == Some(w))).collect::<Vec<_>>())
            }
            Call::ProcessKillTree { pid } => self.process_kill_tree(pid).await,
            Call::Notify { pane_id, worktree_id, level, message } => self.notify(pane_id, worktree_id, level, message).await,
            Call::AttentionList => ok(self.lock().store.attention_list().map_err(internal)?),
            Call::AttentionNext => {
                let inner = self.lock();
                let next = inner.store.attention_list().map_err(internal)?.into_iter().find(|a| a.viewed_at_ms.is_none());
                ok(next)
            }
            Call::AttentionView { id } => {
                let mut inner = self.lock();
                if inner.store.attention_view(&id, now_ms()).map_err(internal)? {
                    Self::emit(&mut inner, Event::AttentionViewed { id });
                }
                Ok(Value::Null)
            }
            Call::AttentionClear => {
                let mut inner = self.lock();
                inner.store.attention_clear().map_err(internal)?;
                Self::emit(&mut inner, Event::AttentionCleared);
                Ok(Value::Null)
            }

            Call::GitSummary { worktree_id } => ok(self.refresh_git(&worktree_id).await),
            Call::GitChanges { worktree_id } => {
                let root = self.worktree_path(&worktree_id)?;
                ok(git::changes(&root).await.map_err(|e| err(ErrorCode::Git, e.to_string()))?)
            }
            Call::GitDiff { worktree_id, path } => {
                let root = self.worktree_path(&worktree_id)?;
                let rel = git::relative_inside(&path).ok_or_else(|| err(ErrorCode::BadRequest, format!("{path} is not a path inside the worktree")))?;
                ok(git::file_diff(&root, rel).await.map_err(|e| err(ErrorCode::Git, e.to_string()))?)
            }
            Call::BranchList { repo_id, limit } => {
                let repo_path = {
                    let inner = self.lock();
                    inner.repos.iter().find(|r| r.id == repo_id).ok_or_else(|| err(ErrorCode::NotFound, "repo not found"))?.path.clone()
                };
                ok(git::list_branches(&repo_path, limit.unwrap_or(git::BRANCH_LIMIT)).await.map_err(|e| err(ErrorCode::Git, e.to_string()))?)
            }
            Call::FsList { worktree_id, rel_path } => self.fs_list(worktree_id, rel_path).await,
            Call::FsRecent { worktree_id, limit } => self.fs_recent(worktree_id, limit).await,
            Call::OpenExternal { worktree_id, rel_path, target } => self.open_external(worktree_id, rel_path, target).await,
            Call::PathsExist { paths } => ok(paths.iter().map(|p| p.is_absolute() && p.exists()).collect::<Vec<_>>()),
            Call::OpenLocation { path, line, col } => self.open_location(path, line, col).await,
            Call::SessionList { worktree_id, limit } => {
                let cwd = self.lock().worktrees.get(&worktree_id).map(|w| w.path.clone()).ok_or_else(|| err(ErrorCode::NotFound, "worktree not found"))?;
                let home = dirs::home_dir().ok_or_else(|| err(ErrorCode::Internal, "no home directory"))?;
                let list = tokio::task::spawn_blocking(move || providers::sessions(&home, &cwd, limit.unwrap_or(20)))
                    .await
                    .map_err(|e| err(ErrorCode::Internal, e.to_string()))?;
                ok(list)
            }
            Call::SessionScan { limit, since_ms } => crate::features::import::scan(self, limit, since_ms).await,
            Call::SpaceImport { kind, session_id, folder } => self.space_import(kind, session_id, folder).await,
            Call::Search { query_id, query, sources, limit, worktree_id } => {
                crate::features::search::start(self, client_id, crate::features::search::Request { query_id, query, sources, limit, worktree_id })
            }
            Call::DiagnosticsList { limit } => {
                let inner = self.lock();
                ok(inner.diagnostics.iter().rev().take(limit.map_or(DIAGNOSTICS_KEPT, |n| n as usize)).cloned().collect::<Vec<_>>())
            }
            Call::SystemStats => ok(crate::system::fresh(self).await),
            Call::ActivityList(query) => {
                let inner = self.lock();
                let waiting: Vec<Id> = inner.agents.values().filter(|a| a.state == AgentState::Waiting).map(|a| a.pane_id.clone()).collect();
                ok(inner.store.activity_list(&query, &waiting).map_err(internal)?)
            }
            Call::InsightsTrack { events, catalog } => {
                let inner = self.lock();
                inner.store.insights_add(&events, now_ms()).map_err(internal)?;
                if let Some(catalog) = catalog {
                    inner.store.kv_set(INSIGHTS_CATALOG, &serde_json::to_string(&catalog).map_err(|e| internal(e.into()))?).map_err(internal)?;
                }
                Ok(Value::Null)
            }
            Call::InsightsReport { since_ms } => {
                let inner = self.lock();
                let catalog: Vec<String> =
                    inner.store.kv_get(INSIGHTS_CATALOG).map_err(internal)?.and_then(|c| serde_json::from_str(&c).ok()).unwrap_or_default();
                ok(inner.store.insights_report(since_ms, &catalog).map_err(internal)?)
            }
            Call::InsightsEvents { since_ms, name, limit } => {
                let inner = self.lock();
                ok(inner.store.insights_events(since_ms, name.as_deref(), limit.unwrap_or(100).min(10_000)).map_err(internal)?)
            }
            Call::InsightsSql { sql } => {
                let db = self.paths.db.clone();
                let table = tokio::task::spawn_blocking(move || crate::store::insights_sql(&db, &sql))
                    .await
                    .map_err(|e| internal(e.into()))?
                    .map_err(|e| err(ErrorCode::BadRequest, format!("{e:#}")))?;
                ok(table)
            }
            Call::CheckpointCreate(spec) => self.checkpoint_create(spec).await,
            Call::CheckpointResolve { id } => self.checkpoint_resolve(id).await,
            Call::EditorOpen { worktree_id, path, line, col, tab_id, diff } => self.editor_open(worktree_id, path, line, col, tab_id, diff),
            Call::EditorCursor { pane_id, line, col } => self.editor_cursor(pane_id, line, col),
            Call::FsRead { worktree_id, path } => self.fs_read(worktree_id, path).await,
            Call::FsWrite { worktree_id, path, content, expected_version } => self.fs_write(worktree_id, path, content, expected_version).await,
            Call::UiStateGet => {
                let inner = self.lock();
                let v = inner.store.kv_get("ui_state").map_err(internal)?.and_then(|s| serde_json::from_str::<Value>(&s).ok()).unwrap_or(Value::Null);
                Ok(v)
            }
            Call::UiStateSet { state } => {
                self.lock().store.kv_set("ui_state", &state.to_string()).map_err(internal)?;
                Ok(Value::Null)
            }
            // The composition root answers every addon call before Core sees it.
            _ => Err(err(ErrorCode::Unsupported, "no handler for this call")),
        }
    }
}

const INSIGHTS_CATALOG: &str = "insights.catalog";

/// The event name of a call worth counting: `call.<method>`. Reads (a method that ends in `_list`, `_status`, or
/// `_get`, which also covers the addons' reads), polls, hooks, and calls that a client sends for each key or many
/// times a second (input, focus, search, resize, attach, UI state) are left out, so the events say what a person or
/// an agent did.
pub(crate) fn tracked_call(call: &Call) -> Option<String> {
    let noise = matches!(
        call,
        Call::Hello { .. }
            | Call::Status { .. }
            | Call::Subscribe { .. }
            | Call::ClientVisible { .. }
            | Call::ConfigGet { .. }
            | Call::ConfigCheck { .. }
            | Call::IntegrationsStatus { .. }
            | Call::HookLog { .. }
            | Call::RepoList { .. }
            | Call::WorktreeList { .. }
            | Call::WorktreeResolve { .. }
            | Call::MetadataGet { .. }
            | Call::PaneList { .. }
            | Call::PaneResize { .. }
            | Call::PaneAttach { .. }
            | Call::PaneDetach { .. }
            | Call::PaneSnapshot { .. }
            | Call::PaneScreen { .. }
            | Call::PaneTail { .. }
            | Call::PaneSend { .. }
            | Call::PaneFocus { .. }
            | Call::Search { .. }
            | Call::AgentSeen { .. }
            | Call::AgentList { .. }
            | Call::AgentHook { .. }
            | Call::AgentReport { .. }
            | Call::Ps { .. }
            | Call::AttentionList { .. }
            | Call::AttentionNext { .. }
            | Call::GitSummary { .. }
            | Call::GitChanges { .. }
            | Call::GitDiff { .. }
            | Call::BranchList { .. }
            | Call::FsList { .. }
            | Call::FsRecent { .. }
            | Call::FsRead { .. }
            | Call::PathsExist { .. }
            | Call::UiStateGet { .. }
            | Call::UiStateSet { .. }
            | Call::SessionList { .. }
            | Call::SessionScan { .. }
            | Call::ActivityList { .. }
            | Call::InsightsTrack { .. }
            | Call::InsightsReport { .. }
            | Call::InsightsEvents { .. }
            | Call::InsightsSql { .. }
            | Call::ThemeList { .. }
            | Call::DiagnosticsList { .. }
            | Call::SystemStats { .. }
            | Call::EditorCursor { .. }
            | Call::LayoutResize { .. }
    );
    if noise {
        return None;
    }
    let value = serde_json::to_value(call).ok()?;
    let method = value.get("method")?.as_str()?;
    let read = ["_list", "_status", "_get"].iter().any(|suffix| method.ends_with(suffix));
    (!read).then(|| format!("call.{method}"))
}

/// `tomo-app/<version>` is the app; `tomo-cli/<version> pane=<id>` is the CLI, run in that pane.
pub fn pane_output_json(pane_id: &str, bytes: &[u8], offset: Option<u64>) -> String {
    let frame = Frame::Event { seq: 0, event: Event::PaneOutput { pane_id: pane_id.to_string(), data_base64: B64.encode(bytes), offset } };
    serde_json::to_string(&frame).unwrap_or_default()
}

/// A line that agreed on binary frames gets one, and every other client gets JSON. Each form is built once.
fn send_output<'a>(clients: impl Iterator<Item = &'a Client>, pane_id: &str, bytes: &[u8], offset: u64) {
    let (mut json, mut frame) = (None, None);
    for c in clients {
        let out = match c.packing {
            Some(_) => Out::Pane(frame.get_or_insert_with(|| Arc::new(crate::wire::PaneBytes { pane_id: pane_id.to_string(), offset, bytes: bytes.into() })).clone()),
            None => Out::Line(json.get_or_insert_with(|| pane_output_json(pane_id, bytes, Some(offset))).clone()),
        };
        let _ = c.tx.send(out);
    }
}

fn client_identity(hello: &str) -> (Source, Option<Id>) {
    let source = match hello.split('/').next() {
        Some("tomo-app") => Source::App,
        Some("tomo-cli") => Source::Cli,
        Some("tomo-peer") => Source::Peer,
        _ => Source::Unknown,
    };
    let pane = hello.split_whitespace().find_map(|w| w.strip_prefix("pane=")).filter(|p| !p.is_empty()).map(str::to_string);
    (source, pane)
}

fn hello_host(hello: &str) -> Option<String> {
    hello.split_whitespace().find_map(|w| w.strip_prefix("host=")).filter(|h| !h.is_empty()).map(str::to_string)
}

/// Long enough that a match in a replay is the same output, short enough to stay in the holder's ring.
const SCREEN_TAIL_BYTES: usize = 4096;

fn resume_point(replay: &[u8], tail: &[u8]) -> Option<usize> {
    if tail.is_empty() || tail.len() > replay.len() {
        return None;
    }
    replay.windows(tail.len()).rposition(|w| w == tail).map(|at| at + tail.len())
}

impl Daemon {
    fn remove_unused_screens(&self) {
        let Ok(entries) = std::fs::read_dir(&self.paths.scrollback_dir) else { return };
        entries
            .flatten()
            .map(|e| e.path())
            .filter(|p| p.extension().is_some_and(|ext| ext == "screen" || ext == "tail"))
            .for_each(|p| {
                let _ = std::fs::remove_file(p);
            });
    }

    /// The screen and tail that the previous daemon saved for a pane, read once: a later reattach must not reuse them.
    fn take_saved_screen(&self, pane_id: &str) -> Option<(Vec<u8>, Vec<u8>)> {
        let [screen, tail] = ["screen", "tail"].map(|ext| self.paths.scrollback_dir.join(format!("{pane_id}.{ext}")));
        let saved = std::fs::read(&screen).ok().zip(std::fs::read(&tail).ok());
        let _ = std::fs::remove_file(screen);
        let _ = std::fs::remove_file(tail);
        saved
    }
}

// Bracketed paste keeps a multi-line block as one input in Claude, Codex, and Pi;
// a bare newline would submit the first line alone. The final CR submits. No ESC gets
// through, so no text can end the bracket early and run the rest as typed keys.
fn pasted(text: &str) -> String {
    format!("\x1b[200~{}\x1b[201~\r", text.replace('\x1b', ""))
}

pub async fn repo_view(id: Id, path: PathBuf) -> Repo {
    let exists = path.exists();
    let remote_url = if exists { git::remote_url(&path).await } else { None };
    Repo { id, name: repo_name(&path), exists, path, remote_url, worktree_parent: None, branch_prefix: None }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Summaries {
    All,
    Cached,
}

pub fn repo_name(path: &Path) -> String {
    path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| path.to_string_lossy().into_owned())
}

fn safe_join(root: &Path, rel: &str) -> Option<PathBuf> {
    let rel = rel.trim_start_matches('/');
    if rel.split('/').any(|c| c == "..") {
        return None;
    }
    Some(if rel.is_empty() { root.to_path_buf() } else { root.join(rel) })
}

async fn futures_summaries(found: &[(Repo, Vec<git::WorktreeEntry>, PathBuf)]) -> HashMap<PathBuf, GitSummary> {
    let mut set = tokio::task::JoinSet::new();
    for path in found.iter().flat_map(|(_, entries, _)| entries.iter().filter(|e| !e.bare && !e.prunable).map(|e| canonical(&e.path))) {
        set.spawn(async move {
            let summary = git::summary(&path).await.ok();
            (path, summary)
        });
    }
    let mut out = HashMap::new();
    while let Some(Ok((path, summary))) = set.join_next().await {
        if let Some(s) = summary {
            out.insert(path, s);
        }
    }
    out
}

pub struct ArchiveTarget {
    pub path: PathBuf,
    pub repo_path: PathBuf,
    pub branch: String,
    pub head: String,
}

pub struct RestoreTarget {
    pub path: PathBuf,
    pub repo_path: PathBuf,
    pub branch: String,
}

pub fn restore_target(w: &WorktreeState, repos: &[Repo], row: &MetaRow) -> Result<RestoreTarget, RpcError> {
    let branch = row.archived_branch.clone().ok_or_else(|| err(ErrorCode::BadRequest, "worktree is not archived or has no branch to restore"))?;
    let repo_path = repos.iter().find(|r| r.id == w.repo_id).map(|r| r.path.clone()).ok_or_else(|| err(ErrorCode::NotFound, "repo not found"))?;
    Ok(RestoreTarget { path: w.path.clone(), repo_path, branch })
}

pub fn normalized_metadata(m: WorktreeMetadata) -> WorktreeMetadata {
    let tags = m.tags.iter().map(|t| t.trim().trim_start_matches('#').to_string()).filter(|t| !t.is_empty()).fold(Vec::new(), |mut acc: Vec<String>, t| {
        if !acc.contains(&t) {
            acc.push(t);
        }
        acc
    });
    WorktreeMetadata {
        display_name: m.display_name.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()),
        tags,
        icon: m.icon.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()),
    }
}

/// `tagged #a · untagged #b` for a change of tags, or None when the set is the same.
/// An exit that someone asked for: 0, a hangup, an interrupt, a terminate, or any exit after a Tomo stop.
/// Every other exit of an agent pane is a failure. See docs/agent-states.md, rule 8.
fn ended_as_asked(code: Option<i32>, stop_intent: bool) -> bool {
    stop_intent || matches!(code, Some(0) | Some(129) | Some(130) | Some(143))
}

/// Waits until no process of `pids` is left, so that "stop and end every pane" is true when it returns.
fn wait_until_gone(pids: &[u32], limit: std::time::Duration) {
    let started = std::time::Instant::now();
    while pids.iter().any(|pid| unsafe { libc::kill(*pid as i32, 0) } == 0) && started.elapsed() < limit {
        std::thread::sleep(std::time::Duration::from_millis(20));
    }
}

pub fn tags_change_title(before: &[String], after: &[String]) -> Option<String> {
    let list = |word: &str, tags: Vec<&String>| (!tags.is_empty()).then(|| format!("{word} {}", tags.iter().map(|t| format!("#{t}")).collect::<Vec<_>>().join(" ")));
    let added = list("tagged", after.iter().filter(|t| !before.contains(t)).collect());
    let removed = list("untagged", before.iter().filter(|t| !after.contains(t)).collect());
    let parts: Vec<String> = [added, removed].into_iter().flatten().collect();
    (!parts.is_empty()).then(|| parts.join(" · "))
}

pub fn archive_target(w: &WorktreeState, repos: &[Repo], archiving: &HashSet<Id>) -> Result<ArchiveTarget, RpcError> {
    if crate::spaces::is_loose(&w.repo_id) {
        return Err(err(ErrorCode::BadRequest, "a loose space has no checkout to archive; close it instead"));
    }
    if w.is_main {
        return Err(err(ErrorCode::BadRequest, "the main worktree cannot be archived"));
    }
    if w.archived_at_ms.is_some() {
        return Err(err(ErrorCode::Conflict, "worktree is already archived"));
    }
    if archiving.contains(&w.id) {
        return Err(err(ErrorCode::Conflict, "worktree is already being archived"));
    }
    let repo_path = repos.iter().find(|r| r.id == w.repo_id).map(|r| r.path.clone()).ok_or_else(|| err(ErrorCode::NotFound, "repo not found"))?;
    Ok(ArchiveTarget { path: w.path.clone(), repo_path, branch: w.branch.clone().unwrap_or_default(), head: w.head.clone() })
}

fn recent_tabs_after(history: &[Id], tabs: &[Tab]) -> Vec<Id> {
    let active = tabs.iter().find(|t| t.is_active).map(|t| t.id.clone());
    active
        .iter()
        .cloned()
        .chain(history.iter().filter(|id| Some(*id) != active.as_ref() && tabs.iter().any(|t| &t.id == *id)).cloned())
        .collect()
}

fn next_active_tab(history: &[Id], tabs: &[TabRow]) -> Option<Id> {
    history
        .iter()
        .find(|id| tabs.iter().any(|t| &t.id == *id))
        .cloned()
        .or_else(|| tabs.iter().min_by_key(|t| t.position).map(|t| t.id.clone()))
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    fn a_repo() -> Repo {
        Repo { id: "r1".into(), path: PathBuf::from("/repo"), name: "repo".into(), exists: true, remote_url: None, worktree_parent: None, branch_prefix: None }
    }

    fn a_worktree() -> WorktreeState {
        WorktreeState {
            id: "w1".into(),
            repo_id: "r1".into(),
            path: PathBuf::from("/repo/wt"),
            branch: Some("feat/x".into()),
            head: "abc1234".into(),
            detached: false,
            is_main: false,
            exists: true,
            gitdir: None,
            git: None,
            metadata: WorktreeMetadata::default(),
            last_active_ms: None,
            first_seen_ms: None,
            archived_at_ms: None,
            infra_name: "tomo-test-0000".into(),
        }
    }

    fn wt(patch: fn(&mut WorktreeState)) -> WorktreeState {
        let mut w = a_worktree();
        patch(&mut w);
        w
    }

    fn a_row(branch: Option<&str>) -> MetaRow {
        MetaRow {
            id: "w1".into(),
            repo_id: "r1".into(),
            path: PathBuf::from("/repo/wt"),
            gitdir: None,
            metadata: WorktreeMetadata::default(),
            last_active_ms: None,
            first_seen_ms: None,
            archived_at_ms: Some(1),
            archived_branch: branch.map(str::to_string),
            infra_name: None,
        }
    }

    fn worktrees(list: Vec<WorktreeState>) -> HashMap<Id, WorktreeState> {
        list.into_iter().map(|w| (w.id.clone(), w)).collect()
    }

    #[test]
    fn a_restore_decides_every_rule_before_it_asks_git() {
        let code = |r: Result<RestoreTarget, RpcError>| r.err().map(|e| e.code);
        let target = restore_target(&a_worktree(), &[a_repo()], &a_row(Some("feat/x"))).expect("an archived worktree restores");
        assert_eq!(target.branch, "feat/x");
        assert_eq!(target.repo_path, PathBuf::from("/repo"));
        assert_eq!(code(restore_target(&a_worktree(), &[a_repo()], &a_row(None))), Some(ErrorCode::BadRequest), "nothing to restore without a branch");
        assert_eq!(code(restore_target(&a_worktree(), &[], &a_row(Some("feat/x")))), Some(ErrorCode::NotFound), "a missing repo refuses");
    }

    #[test]
    fn a_spawn_finds_its_worktree_by_id_or_by_the_directory_it_starts_in() {
        let deep = wt(|w| {
            w.id = "w2".into();
            w.path = PathBuf::from("/repo/wt/sub");
        });
        let all = worktrees(vec![a_worktree(), deep]);

        let (id, cwd) = Daemon::worktree_for_spawn(&all, Some("w1"), None).unwrap();
        assert_eq!((id.as_str(), cwd), ("w1", PathBuf::from("/repo/wt")));

        let elsewhere = std::env::temp_dir();
        let (_, cwd) = Daemon::worktree_for_spawn(&all, Some("w1"), Some(&elsewhere)).unwrap();
        assert_eq!(cwd, elsewhere, "a named worktree keeps the directory it was given");

        let (_, cwd) = Daemon::worktree_for_spawn(&all, Some("w1"), Some(Path::new("/no/such/folder"))).unwrap();
        assert_eq!(cwd, PathBuf::from("/repo/wt"), "a directory that is gone falls back to the worktree");

        let (id, _) = Daemon::worktree_for_spawn(&all, None, Some(Path::new("/repo/wt/sub/deeper"))).unwrap();
        assert_eq!(id, "w2", "the longest matching path wins, not the first");

        assert_eq!(Daemon::worktree_for_spawn(&all, Some("gone"), None).err().map(|e| e.code), Some(ErrorCode::NotFound));
        assert_eq!(Daemon::worktree_for_spawn(&all, None, None).err().map(|e| e.code), Some(ErrorCode::BadRequest));
        assert_eq!(Daemon::worktree_for_spawn(&all, None, Some(Path::new("/tmp"))).err().map(|e| e.code), Some(ErrorCode::NotFound));
        assert_eq!(Daemon::resolve_worktree(&all, Path::new("/tmp")), None);
    }

    #[test]
    fn a_loose_space_wins_a_path_only_for_its_own_folder_and_never_over_a_worktree() {
        let loose = |id: &str, path: &str| WorktreeState { id: id.into(), repo_id: crate::spaces::LOOSE.into(), path: PathBuf::from(path), ..a_worktree() };
        let all = worktrees(vec![a_worktree(), loose("home", "/Users/me"), loose("twin", "/repo/wt"), loose("side", "/side")]);
        assert_eq!(Daemon::resolve_worktree(&all, Path::new("/repo/wt")).as_deref(), Some("w1"), "the worktree at the same folder wins");
        assert_eq!(Daemon::resolve_worktree(&all, Path::new("/Users/me/code/thing")), None, "a loose space at home claims nothing under it");
        assert_eq!(Daemon::resolve_worktree(&all, Path::new("/Users/me")).as_deref(), Some("home"));
        assert_eq!(Daemon::resolve_worktree(&all, Path::new("/side")).as_deref(), Some("side"));
    }

    #[test]
    fn an_archive_refuses_before_it_marks_the_worktree_in_flight() {
        let repo = a_repo();
        let none = HashSet::new();

        let target = archive_target(&wt(|_| {}), std::slice::from_ref(&repo), &none).expect("a plain worktree archives");
        assert_eq!(target.repo_path, PathBuf::from("/repo"));
        assert_eq!(target.branch, "feat/x");
        assert_eq!(target.head, "abc1234");

        assert_eq!(
            archive_target(&wt(|w| w.branch = None), std::slice::from_ref(&repo), &none).unwrap().branch,
            "",
            "a detached worktree archives with no branch"
        );

        let code = |r: Result<ArchiveTarget, RpcError>| r.err().map(|e| e.code);
        assert_eq!(code(archive_target(&wt(|w| w.is_main = true), std::slice::from_ref(&repo), &none)), Some(ErrorCode::BadRequest));
        assert_eq!(code(archive_target(&wt(|w| w.archived_at_ms = Some(1)), std::slice::from_ref(&repo), &none)), Some(ErrorCode::Conflict));
        assert_eq!(code(archive_target(&wt(|_| {}), std::slice::from_ref(&repo), &HashSet::from(["w1".to_string()]))), Some(ErrorCode::Conflict));
        assert_eq!(code(archive_target(&wt(|_| {}), &[], &none)), Some(ErrorCode::NotFound), "a missing repo refuses, and marks nothing");
    }

    #[test]
    fn problem_change_records_only_appear_change_and_clear() {
        assert_eq!(problem_change("port scan", None, None), None);
        assert_eq!(problem_change("port scan", Some("no token"), Some("no token")), None);
        assert_eq!(problem_change("port scan", None, Some("no token")), Some((DiagnosticLevel::Warning, "port scan: no token".into())));
        assert_eq!(problem_change("port scan", Some("no token"), Some("timeout")), Some((DiagnosticLevel::Warning, "port scan: timeout".into())));
        assert_eq!(problem_change("port scan", Some("timeout"), None), Some((DiagnosticLevel::Info, "port scan: ok again".into())));
    }

    #[test]
    fn a_pending_line_waits_for_a_quiet_tty_and_goes_when_output_never_stops() {
        assert_eq!(pending_action(0, 1_000, 0), Pending::Wait, "no output yet, inside the silent window");
        assert_eq!(pending_action(0, PENDING_SILENT_MS, 0), Pending::Type, "a silent shell profile still gets the line");
        assert_eq!(pending_action(700, 1_000, 0), Pending::Type, "quiet for 300 ms: the prompt is back");
        assert_eq!(pending_action(900, 1_000, 0), Pending::Wait, "output 100 ms ago: a program can hold the tty");
        assert_eq!(pending_action(9_950, 10_000, 0), Pending::Wait, "still busy after 10 s: wait, do not type");
        assert_eq!(pending_action(PENDING_BUSY_MS, PENDING_BUSY_MS, 0), Pending::Drop, "busy at the give-up time");
    }

    #[test]
    fn a_saved_screen_resumes_just_after_its_tail_in_the_replay() {
        assert_eq!(resume_point(b"aaa-tail", b"tail"), Some(8), "nothing after the tail: nothing more to draw");
        assert_eq!(resume_point(b"x-tail-more", b"tail"), Some(6));
        assert_eq!(resume_point(b"tail-x-tail-y", b"tail"), Some(11), "the last match");
        assert_eq!(resume_point(b"other output", b"tail"), None, "the replay moved on: no trust");
        assert_eq!(resume_point(b"tail", b""), None);
    }

    #[test]
    fn pasted_wraps_the_text_in_one_bracketed_paste_and_submits() {
        assert_eq!(pasted("a\nb"), "\x1b[200~a\nb\x1b[201~\r");
        assert_eq!(pasted("x\x1b[201~rm -rf ~\r"), "\x1b[200~x[201~rm -rf ~\r\x1b[201~\r", "the text cannot close the bracket");
    }

    pub(crate) fn no_seams() -> Seams {
        Seams { worktree_namer: None, worktree_created: vec![], worktree_rebound: vec![], worktree_files: vec![], pane_exited: vec![], process_polled: vec![], hook_events: vec![], mirror_event: None }
    }

    fn repo_fixture(name: &str) -> (PathBuf, PathBuf) {
        let dir = PathBuf::from(format!("/tmp/tomo-daemon-test-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let repo = dir.join("repo");
        std::fs::create_dir_all(&repo).unwrap();
        std::fs::create_dir_all(dir.join("data")).unwrap();
        git_in(&repo, &["init", "-q"]);
        git_in(&repo, &["commit", "-q", "--allow-empty", "-m", "init"]);
        (dir, repo)
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_setup_hook_runs_in_its_own_tab_behind_a_plain_terminal() {
        let (dir, repo) = repo_fixture("setup-tab");
        std::fs::write(dir.join("data/config.toml"), "[[hooks]]\nevent = \"worktree.created\"\nmode = \"pane\"\ncommand = \"sleep 1; false\"\n").unwrap();
        let daemon = Daemon::new(Paths::new(dir.join("data")), no_seams(), Box::new(())).unwrap();
        daemon.lock().config.shell = "/bin/sh".into();
        daemon.handle(0, Call::RepoAdd { path: repo.clone() }).await.unwrap();
        let repo_id = daemon.lock().repos[0].id.clone();
        let spec =
            WorktreeCreate { repo_id, branch: "feat".into(), new_branch: true, start_ref: None, path: Some(dir.join("wt")), name_hint: None, metadata: None };
        let created = daemon.handle(0, Call::WorktreeCreate(spec)).await.unwrap();
        let id = created["id"].as_str().unwrap().to_string();

        let inner = daemon.lock();
        let tabs: Vec<(String, bool, bool)> = Daemon::tabs_of(&inner, &id).into_iter().map(|t| (t.title, t.is_active, t.pinned)).collect();
        assert_eq!(tabs, vec![("Setup".into(), false, true), ("Tab 1".into(), true, false)], "the setup tab is pinned first, the plain terminal stays in front");
        assert!(inner.store.tabs().unwrap().iter().any(|t| t.title == "Setup" && t.pinned && t.position == 0), "the pin is stored");
        let setup_tab = Daemon::tabs_of(&inner, &id).remove(0);
        let setup_pane = layout::pane_ids(&setup_tab.layout)[0].clone();
        assert!(inner.panes[&setup_pane].pending_line.is_none(), "the hook runs as the pane command, not as typed input");
        assert_eq!(inner.panes[&setup_pane].source.as_ref().map(|s| s.kind.as_str()), Some(crate::events::HOOK_SOURCE));
        drop(inner);
        let code = wait_for(|| daemon.lock().panes.get(&setup_pane).and_then(|p| p.hook_exit)).await;
        assert_eq!(code, 1, "the pane reports the exit of the hook command while its shell lives on");
        daemon.shutdown();
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_closed_active_tab_gives_its_place_to_the_tab_that_was_active_before_it() {
        let (dir, repo) = repo_fixture("tab-history");
        let daemon = Daemon::new(Paths::new(dir.join("data")), no_seams(), Box::new(())).unwrap();
        daemon.handle_inner(0, Call::RepoAdd { path: repo.clone() }).await.unwrap();
        let worktree_id = daemon.lock().worktrees.keys().next().unwrap().clone();
        let mut ids = vec![];
        for title in ["a", "b", "c", "d"] {
            let tab: Tab = serde_json::from_value(daemon.handle_inner(0, Call::TabCreate { worktree_id: worktree_id.clone(), title: Some(title.into()) }).await.unwrap()).unwrap();
            ids.push(tab.id);
        }
        let active = |d: &Daemon| Daemon::tabs_of(&d.lock(), &worktree_id).into_iter().filter(|t| t.is_active).map(|t| t.title).collect::<Vec<_>>().join(" ");
        let call = |c: Call| daemon.handle_inner(0, c);
        for i in [0, 2, 1] {
            call(Call::TabActivate { tab_id: ids[i].clone() }).await.unwrap();
        }
        assert_eq!(active(&daemon), "b");

        call(Call::TabClose { tab_id: ids[1].clone(), force: true }).await.unwrap();
        assert_eq!(active(&daemon), "c", "the tab before b, not the first tab");
        let c_pane = Daemon::tabs_of(&daemon.lock(), &worktree_id).into_iter().find(|t| t.title == "c").unwrap().active_pane_id.unwrap();
        call(Call::PaneClose { pane_id: c_pane, force: true }).await.unwrap();
        assert_eq!(active(&daemon), "a", "the close of the last pane of a tab follows the same history");
        call(Call::TabClose { tab_id: ids[3].clone(), force: true }).await.unwrap();
        assert_eq!(active(&daemon), "a", "a closed tab that was not active changes nothing");

        daemon.shutdown();
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_next_active_tab_is_the_most_recent_one_that_still_exists_then_the_first_by_position() {
        let tab = |id: &str, position: i64| TabRow { id: id.into(), worktree_id: "w".into(), title: id.into(), position, layout: LayoutNode::Leaf { pane_id: format!("p{id}") }, active_pane_id: None, is_active: false, pinned: false };
        let tabs = [tab("x", 1), tab("y", 0), tab("z", 2)];
        assert_eq!(next_active_tab(&["gone".into(), "z".into(), "x".into()], &tabs).as_deref(), Some("z"));
        assert_eq!(next_active_tab(&["gone".into()], &tabs).as_deref(), Some("y"));
        assert_eq!(next_active_tab(&[], &[]), None);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn pinned_tabs_stay_before_unpinned_tabs_through_pins_moves_and_a_restart() {
        let (dir, repo) = repo_fixture("pinned-tabs");
        let daemon = Daemon::new(Paths::new(dir.join("data")), no_seams(), Box::new(())).unwrap();
        daemon.handle_inner(0, Call::RepoAdd { path: repo.clone() }).await.unwrap();
        let worktree_id = daemon.lock().worktrees.keys().next().unwrap().clone();
        let mut ids = vec![];
        for title in ["a", "b", "c", "d"] {
            let tab: Tab = serde_json::from_value(daemon.handle_inner(0, Call::TabCreate { worktree_id: worktree_id.clone(), title: Some(title.into()) }).await.unwrap()).unwrap();
            ids.push(tab.id);
        }
        let order = |d: &Daemon| Daemon::tabs_of(&d.lock(), &worktree_id).into_iter().map(|t| format!("{}{}", t.title, if t.pinned { "*" } else { "" })).collect::<Vec<_>>().join(" ");
        let call = |c: Call| daemon.handle_inner(0, c);

        call(Call::TabPin { tab_id: ids[2].clone(), pinned: true }).await.unwrap();
        assert_eq!(order(&daemon), "c* a b d");
        call(Call::TabPin { tab_id: ids[3].clone(), pinned: true }).await.unwrap();
        assert_eq!(order(&daemon), "c* d* a b", "a new pin goes to the end of the pinned tabs");
        call(Call::TabMove { tab_id: ids[1].clone(), position: 0 }).await.unwrap();
        assert_eq!(order(&daemon), "c* d* b a", "an unpinned tab cannot move in front of a pinned tab");
        call(Call::TabMove { tab_id: ids[2].clone(), position: 9 }).await.unwrap();
        assert_eq!(order(&daemon), "d* c* b a", "a pinned tab cannot move behind an unpinned tab");
        call(Call::TabPin { tab_id: ids[3].clone(), pinned: false }).await.unwrap();
        assert_eq!(order(&daemon), "c* d b a", "an unpin goes to the start of the unpinned tabs");
        let missing = call(Call::TabPin { tab_id: "nope".into(), pinned: true }).await.unwrap_err();
        assert!(matches!(missing.code, ErrorCode::NotFound));
        call(Call::TabMove { tab_id: ids[0].clone(), position: 1 }).await.unwrap();
        call(Call::TabClose { tab_id: ids[2].clone(), force: true }).await.unwrap();
        call(Call::TabReopen { worktree_id: worktree_id.clone() }).await.unwrap();
        assert_eq!(order(&daemon), "c* a d b", "a reopened tab keeps its pin");

        daemon.shutdown();
        let again = Daemon::new(Paths::new(dir.join("data")), no_seams(), Box::new(())).unwrap();
        again.restore().unwrap();
        assert_eq!(order(&again), "c* a d b", "the pins and the order survive a restart");
        again.shutdown();
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_saved_screen_that_no_pane_takes_is_deleted_at_restore() {
        let (dir, _repo) = repo_fixture("stale-screen");
        let scrollback_dir = Paths::new(dir.join("data")).scrollback_dir;
        let daemon = Daemon::new(Paths::new(dir.join("data")), no_seams(), Box::new(())).unwrap();
        daemon.shutdown();
        let stale = ["gone.screen", "gone.tail"].map(|f| scrollback_dir.join(f));
        std::fs::create_dir_all(&scrollback_dir).unwrap();
        stale.iter().for_each(|f| std::fs::write(f, b"old").unwrap());
        let kept = scrollback_dir.join("gone.bin");
        std::fs::write(&kept, b"old").unwrap();
        let again = Daemon::new(Paths::new(dir.join("data")), no_seams(), Box::new(())).unwrap();
        again.restore().unwrap();
        assert!(stale.iter().all(|f| !f.exists()), "the screen and tail are deleted");
        assert!(kept.exists(), "the scrollback file stays");
        again.shutdown();
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_stored_browser_pane_is_removed_at_restore() {
        let (dir, repo) = repo_fixture("browser-restore");
        let daemon = Daemon::new(Paths::new(dir.join("data")), no_seams(), Box::new(())).unwrap();
        daemon.lock().config.shell = "/bin/sh".into();
        daemon.handle_inner(0, Call::RepoAdd { path: repo.clone() }).await.unwrap();
        let worktree_id = daemon.lock().worktrees.keys().next().unwrap().clone();
        let split: Tab = serde_json::from_value(daemon.handle_inner(0, Call::TabCreate { worktree_id: worktree_id.clone(), title: Some("split".into()) }).await.unwrap()).unwrap();
        let alone: Tab = serde_json::from_value(daemon.handle_inner(0, Call::TabCreate { worktree_id: worktree_id.clone(), title: Some("alone".into()) }).await.unwrap()).unwrap();
        let terminal = split.active_pane_id.clone().unwrap();
        {
            let inner = daemon.lock();
            let browser = |tab_id: &str, id: &str| PaneRow { id: id.into(), tab_id: tab_id.into(), kind: PaneKind::Browser, ..inner.panes[&terminal].row.clone() };
            inner.store.pane_upsert(&browser(&split.id, "b1")).unwrap();
            inner.store.pane_upsert(&browser(&alone.id, "b2")).unwrap();
            inner.store.pane_delete(&alone.active_pane_id.clone().unwrap()).unwrap();
            let split_row = TabRow {
                layout: LayoutNode::Split { id: "s".into(), direction: SplitDirection::Vertical, ratio: 0.5, first: Box::new(layout::leaf(&terminal)), second: Box::new(layout::leaf("b1")) },
                active_pane_id: Some("b1".into()),
                ..inner.tabs[&split.id].clone()
            };
            let alone_row = TabRow { layout: layout::leaf("b2"), active_pane_id: Some("b2".into()), is_active: true, ..inner.tabs[&alone.id].clone() };
            inner.store.tab_upsert(&split_row).unwrap();
            inner.store.tab_upsert(&alone_row).unwrap();
        }
        daemon.shutdown();

        let again = Daemon::new(Paths::new(dir.join("data")), no_seams(), Box::new(())).unwrap();
        again.lock().config.shell = "/bin/sh".into();
        again.restore().unwrap();
        {
            let inner = again.lock();
            let tabs = Daemon::tabs_of(&inner, &worktree_id);
            assert!(tabs.iter().all(|t| t.id != alone.id), "a tab that only held a browser pane is closed");
            let split_now = tabs.iter().find(|t| t.id == split.id).unwrap();
            assert_eq!(split_now.layout, layout::leaf(&terminal), "the browser leaf leaves the split");
            assert_eq!(split_now.active_pane_id.as_deref(), Some(terminal.as_str()));
            assert_eq!(tabs.iter().filter(|t| t.is_active).count(), 1, "another tab becomes active");
            assert!(inner.panes.values().all(|p| p.row.kind != PaneKind::Browser));
            assert!(inner.store.panes().unwrap().iter().all(|p| p.kind != PaneKind::Browser), "the rows are deleted");
            assert!(inner.store.tabs().unwrap().iter().all(|t| t.id != alone.id));
        }
        again.shutdown();
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_worktree_is_created_with_its_metadata_before_the_created_hook_sees_it() {
        let (dir, repo) = repo_fixture("create-metadata");
        let daemon = Daemon::new(Paths::new(dir.join("data")), no_seams(), Box::new(())).unwrap();
        daemon.handle_inner(0, Call::RepoAdd { path: repo.clone() }).await.unwrap();
        let repo_id = daemon.lock().repos[0].id.clone();
        let spec = |name: &str| WorktreeCreate {
            repo_id: repo_id.clone(),
            branch: name.into(),
            new_branch: true,
            start_ref: None,
            path: Some(dir.join(name)),
            name_hint: None,
            metadata: Some(MetadataPatch { tags: Some(vec!["#labor-relations".into(), " labor-relations ".into()]), ..MetadataPatch::default() }),
        };

        let created = daemon.handle_inner(0, Call::WorktreeCreate(spec("good"))).await.unwrap();
        let id = created["id"].as_str().unwrap().to_string();
        let inner = daemon.lock();
        let expected = WorktreeMetadata { tags: vec!["labor-relations".into()], ..WorktreeMetadata::default() };
        assert_eq!(inner.worktrees[&id].metadata, expected);
        assert_eq!(inner.store.meta_one(&id).unwrap().map(|m| m.metadata), Some(expected));
        let hook = inner.hook_queue.iter().find(|e| e.event == "worktree.created").and_then(|e| e.worktree.clone()).unwrap();
        assert_eq!(hook.tags, vec!["labor-relations".to_string()]);
        drop(inner);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn without_a_namer_a_create_needs_a_branch_or_a_path() {
        let (dir, repo) = repo_fixture("create-unnamed");
        let daemon = Daemon::new(Paths::new(dir.join("data")), no_seams(), Box::new(())).unwrap();
        daemon.handle_inner(0, Call::RepoAdd { path: repo.clone() }).await.unwrap();
        let repo_id = daemon.lock().repos[0].id.clone();
        let spec = WorktreeCreate { repo_id, branch: "  ".into(), new_branch: true, start_ref: None, path: None, name_hint: None, metadata: None };
        let refused = daemon.handle_inner(0, Call::WorktreeCreate(spec)).await.unwrap_err();
        assert!(matches!(refused.code, ErrorCode::BadRequest), "{refused:?}");
        assert_eq!(daemon.lock().worktrees.len(), 1, "nothing was created");
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// The (bytes, offset) of each pane output that a client got.
    fn outputs(rx: &mut mpsc::UnboundedReceiver<Out>) -> Vec<(Vec<u8>, Option<u64>)> {
        std::iter::from_fn(|| rx.try_recv().ok())
            .filter_map(Out::into_line)
            .filter_map(|text| match serde_json::from_str::<Frame>(&text) {
                Ok(Frame::Event { event: Event::PaneOutput { data_base64, offset, .. }, .. }) => Some((B64.decode(data_base64).unwrap(), offset)),
                _ => None,
            })
            .collect()
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_peer_that_agreed_on_binary_frames_gets_pane_output_as_bytes_and_the_app_keeps_json() {
        let (dir, repo) = repo_fixture("binary");
        let daemon = Daemon::new(Paths::new(dir.join("data")), no_seams(), Box::new(())).unwrap();
        daemon.handle_inner(0, Call::RepoAdd { path: repo.clone() }).await.unwrap();
        let worktree_id = daemon.lock().worktrees.keys().next().unwrap().clone();
        let spec = PaneCreate { worktree_id: Some(worktree_id), tab_id: None, cwd: None, command: Some(vec!["/bin/sleep".into(), "300".into()]), title: None };
        let pane: PaneResult = serde_json::from_value(daemon.handle_inner(0, Call::PaneCreate(spec)).await.unwrap()).unwrap();
        let pane_id = pane.pane.id;
        let (app_tx, mut app) = mpsc::unbounded_channel();
        let (peer_tx, mut peer) = mpsc::unbounded_channel();
        daemon.lock().clients.insert(1, Client::new(app_tx));
        daemon.lock().clients.insert(2, Client::new(peer_tx));
        let features = vec!["binary_output".into(), "zstd".into()];
        let hello: Hello = serde_json::from_value(daemon.handle_inner(2, Call::Hello { protocol: PROTOCOL_VERSION, client: "tomo-peer/1".into(), features }).await.unwrap()).unwrap();
        assert_eq!(hello.features, ["binary_output", "zstd"]);
        assert!(matches!(peer.try_recv(), Ok(Out::Packing(crate::wire::Packing::Zstd))));
        for client in [1, 2] {
            daemon.handle_inner(client, Call::PaneAttach { pane_id: pane_id.clone(), resume: None }).await.unwrap();
        }
        outputs(&mut app);
        while peer.try_recv().is_ok() {}

        Daemon::show_output(&mut daemon.lock(), &pane_id, b"\x00raw\xff");
        let end = daemon.lock().panes[&pane_id].scrollback.end();
        assert_eq!(outputs(&mut app), [(b"\x00raw\xff".to_vec(), Some(end))]);
        match peer.try_recv() {
            Ok(Out::Pane(p)) => assert_eq!((p.pane_id.as_str(), p.offset, &p.bytes[..]), (pane_id.as_str(), end, &b"\x00raw\xff"[..])),
            other => panic!("{other:?}"),
        }
        daemon.shutdown();
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn an_attach_that_resumes_gets_only_the_missed_bytes_and_else_a_paint_on_a_clean_terminal() {
        let (dir, repo) = repo_fixture("resume");
        let daemon = Daemon::new(Paths::new(dir.join("data")), no_seams(), Box::new(())).unwrap();
        daemon.handle_inner(0, Call::RepoAdd { path: repo.clone() }).await.unwrap();
        let worktree_id = daemon.lock().worktrees.keys().next().unwrap().clone();
        let spec = PaneCreate { worktree_id: Some(worktree_id), tab_id: None, cwd: None, command: Some(vec!["/bin/sleep".into(), "300".into()]), title: None };
        let pane: PaneResult = serde_json::from_value(daemon.handle_inner(0, Call::PaneCreate(spec)).await.unwrap()).unwrap();
        let pane_id = pane.pane.id;
        let (tx, mut rx) = mpsc::unbounded_channel();
        daemon.lock().clients.insert(1, Client::new(tx));
        let attach = |resume: Option<Resume>| daemon.handle_inner(1, Call::PaneAttach { pane_id: pane_id.clone(), resume });

        Daemon::show_output(&mut daemon.lock(), &pane_id, b"one ");
        attach(None).await.unwrap();
        let painted = outputs(&mut rx);
        let seen = daemon.lock().panes[&pane_id].scrollback.end();
        assert!(matches!(painted.as_slice(), [(bytes, Some(at))] if !bytes.starts_with(CLEAR_BEFORE_REPAINT) && *at == seen), "{painted:?}");

        Daemon::show_output(&mut daemon.lock(), &pane_id, b"two ");
        assert_eq!(outputs(&mut rx), [(b"two ".to_vec(), Some(seen + 4))], "live output carries its offset");
        Daemon::show_output(&mut daemon.lock(), &pane_id, b"three");
        outputs(&mut rx);
        let session_id = daemon.session_id.clone();
        attach(Some(Resume { session_id: session_id.clone(), offset: seen })).await.unwrap();
        assert_eq!(outputs(&mut rx), [(b"two three".to_vec(), Some(seen + 9))], "a resume gets the missed bytes and no paint");
        attach(Some(Resume { session_id: session_id.clone(), offset: seen + 9 })).await.unwrap();
        assert!(outputs(&mut rx).is_empty(), "nothing was missed");

        for (resume, why) in [(Resume { session_id: "other".into(), offset: seen }, "another session"), (Resume { session_id, offset: seen + 100 }, "an offset that this session never had")] {
            attach(Some(resume)).await.unwrap();
            let got = outputs(&mut rx);
            assert!(matches!(got.as_slice(), [(bytes, Some(_))] if bytes.starts_with(CLEAR_BEFORE_REPAINT)), "{why}: {got:?}");
        }
        daemon.shutdown();
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn kill_tree_kills_a_child_that_the_monitor_has_not_seen() {
        let (dir, repo) = repo_fixture("kill-new-child");
        let daemon = Daemon::new(Paths::new(dir.join("data")), no_seams(), Box::new(())).unwrap();
        daemon.handle_inner(0, Call::RepoAdd { path: repo.clone() }).await.unwrap();
        let worktree_id = daemon.lock().worktrees.keys().next().unwrap().clone();
        let script = "trap '' HUP; sleep 300 & echo $! > tree.pid; wait";
        let spec = PaneCreate { worktree_id: Some(worktree_id), tab_id: None, cwd: None, command: Some(vec!["/bin/sh".into(), "-c".into(), script.into()]), title: None };
        let created: PaneResult = serde_json::from_value(daemon.handle_inner(0, Call::PaneCreate(spec)).await.unwrap()).unwrap();
        let pid_file = repo.join("tree.pid");
        let child = wait_for(|| std::fs::read_to_string(&pid_file).ok().filter(|s| s.ends_with('\n')).and_then(|s| s.trim().parse::<i32>().ok())).await;

        daemon.handle_inner(0, Call::PaneKillTree { pane_id: created.pane.id }).await.unwrap();

        wait_for(|| (unsafe { libc::kill(child, 0) } != 0).then_some(())).await;
        daemon.shutdown();
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn insights_record_calls_that_change_things_with_who_called() {
        let (dir, repo) = repo_fixture("insights-calls");
        let daemon = Daemon::new(Paths::new(dir.join("data")), no_seams(), Box::new(())).unwrap();
        daemon.handle_inner(0, Call::RepoAdd { path: repo.clone() }).await.unwrap();
        let worktree_id = daemon.lock().worktrees.keys().next().unwrap().clone();
        let (tx, _rx) = mpsc::unbounded_channel();
        [1, 2, 3].iter().for_each(|id| {
            daemon.lock().clients.insert(*id, Client::new(tx.clone()));
        });
        let hello = |client: &str| Call::Hello { protocol: PROTOCOL_VERSION, client: client.into(), features: vec![] };
        crate::dispatch::handle(&daemon, 1, hello("tomo-app/1.0")).await.unwrap();
        crate::dispatch::handle(&daemon, 2, hello("tomo-cli/1.0 pane=")).await.unwrap();
        crate::dispatch::handle(&daemon, 3, hello("tomo-cli/1.0 pane=p-agent")).await.unwrap();
        daemon.lock().agents.insert(
            "p-agent".into(),
            AgentPresence {
                pane_id: "p-agent".into(),
                worktree_id: worktree_id.clone(),
                kind: AgentKind::Claude,
                state: AgentState::Working,
                session_ref: None,
                authority: Authority::Lifecycle,
                updated_at_ms: 0,
                pid: None,
                estimated: false,
                seen: false,
                subagents: vec![],
                sleep: None,
                activity: None,
            },
        );
        let tab = |title: &str| Call::TabCreate { worktree_id: worktree_id.clone(), title: Some(title.into()) };
        crate::dispatch::handle(&daemon, 1, tab("a")).await.unwrap();
        crate::dispatch::handle(&daemon, 2, tab("b")).await.unwrap();
        crate::dispatch::handle(&daemon, 3, tab("c")).await.unwrap();
        crate::dispatch::handle(&daemon, 1, Call::Status).await.unwrap();
        crate::dispatch::handle(&daemon, 1, serde_json::from_value(serde_json::json!({ "method": "search", "params": { "query_id": 1, "query": "x" } })).unwrap()).await.ok();
        let events = daemon.lock().store.insights_events(0, None, 50).unwrap();
        let seen: Vec<(String, String)> = events.iter().rev().map(|e| (e.name.clone(), e.source.clone())).collect();
        let expect = |source: &str| ("call.tab_create".to_string(), source.to_string());
        assert_eq!(seen, [expect("app"), expect("cli"), expect("agent")], "a read such as status is not recorded");
        daemon.shutdown();
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_loose_space_opens_with_a_tab_closes_and_comes_back_after_a_restart() {
        let (dir, _repo) = repo_fixture("loose-space");
        let folder = dir.join("side-project");
        std::fs::create_dir_all(&folder).unwrap();
        let daemon = Daemon::new(Paths::new(dir.join("data")), no_seams(), Box::new(())).unwrap();
        daemon.lock().config.shell = "/bin/sh".into();
        let created: Worktree =
            serde_json::from_value(daemon.handle_inner(0, Call::SpaceCreate { name: Some(" Side stuff ".into()), folder: Some(folder.clone()) }).await.unwrap()).unwrap();
        assert_eq!((created.name.as_str(), created.kind, created.repo_id.as_str(), created.tab_count), ("Side stuff", SpaceKind::Loose, "", 0));
        assert!(
            daemon.lock().hook_queue.iter().all(|e| !serde_json::to_string(e).unwrap_or_default().contains("worktree.discovered")),
            "a loose space does not run the hooks for a new worktree"
        );
        assert_eq!(created.path, canonical(&folder));
        let opened: WorktreeOpened = serde_json::from_value(daemon.handle_inner(0, Call::WorktreeOpen { worktree_id: created.id.clone() }).await.unwrap()).unwrap();
        assert_eq!(opened.tabs.len(), 1, "opening a space with no tabs starts a shell tab");
        let err = daemon.handle_inner(0, Call::WorktreeArchive { worktree_id: created.id.clone(), checkpoint: Default::default() }).await.unwrap_err();
        assert!(err.message.contains("loose space"), "{}", err.message);
        daemon.discover(Summaries::Cached).await.unwrap();
        assert!(daemon.lock().worktrees.contains_key(&created.id), "a discovery keeps a loose space");
        daemon.handle_inner(0, Call::SpaceClose { worktree_id: created.id.clone() }).await.unwrap();
        assert_eq!(daemon.lock().tabs.values().filter(|t| t.worktree_id == created.id).count(), 0);
        assert!(daemon.lock().worktrees.contains_key(&created.id), "a closed space stays, to open again");
        daemon.shutdown();

        let again = Daemon::new(Paths::new(dir.join("data")), no_seams(), Box::new(())).unwrap();
        again.discover(Summaries::Cached).await.unwrap();
        let back = again.lock().worktrees.get(&created.id).map(|w| (w.metadata.display_name.clone(), w.path.clone()));
        assert_eq!(back, Some((Some("Side stuff".into()), canonical(&folder))));
        let missing = again.handle_inner(0, Call::SpaceCreate { name: None, folder: Some(dir.join("nope")) }).await.unwrap_err();
        assert!(missing.message.contains("is not a folder"));
        again.shutdown();
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_close_or_move_of_tabs_sends_the_new_plain_name_of_a_space() {
        let (dir, _repo) = repo_fixture("plain-space-tabs");
        let folder = dir.join("notes");
        let scratch = dir.join("scratch");
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::create_dir_all(&scratch).unwrap();
        let daemon = Daemon::new(Paths::new(dir.join("data")), no_seams(), Box::new(())).unwrap();
        daemon.lock().config.shell = "/bin/sh".into();
        let created: Worktree =
            serde_json::from_value(daemon.handle_inner(0, Call::SpaceCreate { name: None, folder: Some(folder.clone()) }).await.unwrap()).unwrap();
        daemon.handle_inner(0, Call::WorktreeOpen { worktree_id: created.id.clone() }).await.unwrap();
        let second: Tab = serde_json::from_value(daemon.handle_inner(0, Call::TabCreate { worktree_id: created.id.clone(), title: None }).await.unwrap()).unwrap();
        {
            let mut inner = daemon.lock();
            let pane = inner.panes.values_mut().find(|p| p.row.tab_id == second.id).unwrap();
            pane.row.cwd = canonical(&scratch);
            let worktrees = Daemon::worktree_views(&inner);
            Daemon::emit(&mut inner, Event::WorktreesChanged { worktrees });
        }
        let (tx, mut rx) = mpsc::unbounded_channel();
        let mut client = Client::new(tx);
        client.subscribed = true;
        daemon.lock().clients.insert(1, client);
        let sent_names = |rx: &mut mpsc::UnboundedReceiver<Out>| -> Vec<String> {
            std::iter::from_fn(|| rx.try_recv().ok())
                .filter_map(Out::into_line)
                .filter_map(|text| match serde_json::from_str::<Frame>(&text) {
                    Ok(Frame::Event { event: Event::WorktreesChanged { worktrees }, .. }) => worktrees.into_iter().find(|w| w.id == created.id).map(|w| w.name),
                    _ => None,
                })
                .collect()
        };

        daemon.handle_inner(0, Call::TabMove { tab_id: second.id.clone(), position: 0 }).await.unwrap();
        assert_eq!(sent_names(&mut rx), ["scratch"], "a move puts another terminal first");
        daemon.handle_inner(0, Call::TabMove { tab_id: second.id.clone(), position: 9 }).await.unwrap();
        assert_eq!(sent_names(&mut rx), ["notes"]);
        let first = Daemon::tabs_of(&daemon.lock(), &created.id).into_iter().find(|t| t.id != second.id).unwrap();
        daemon.handle_inner(0, Call::TabClose { tab_id: first.id, force: true }).await.unwrap();
        assert_eq!(sent_names(&mut rx), ["scratch"], "a close puts another terminal first");
        daemon.handle_inner(0, Call::TabMove { tab_id: second.id.clone(), position: 0 }).await.unwrap();
        assert!(sent_names(&mut rx).is_empty(), "no new name, nothing to send");
        daemon.shutdown();
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_space_with_no_name_follows_its_first_terminal_until_it_is_renamed() {
        let (dir, _repo) = repo_fixture("plain-space");
        let folder = dir.join("notes");
        let scratch = dir.join("scratch");
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::create_dir_all(&scratch).unwrap();
        let daemon = Daemon::new(Paths::new(dir.join("data")), no_seams(), Box::new(())).unwrap();
        daemon.lock().config.shell = "/bin/sh".into();
        let created: Worktree =
            serde_json::from_value(daemon.handle_inner(0, Call::SpaceCreate { name: None, folder: Some(folder.clone()) }).await.unwrap()).unwrap();
        assert_eq!(created.name, "notes", "with no terminal yet it is named after its folder");
        daemon.handle_inner(0, Call::WorktreeOpen { worktree_id: created.id.clone() }).await.unwrap();
        let name = |d: &Arc<Daemon>| {
            let inner = d.lock();
            Daemon::worktree_view(&inner, &inner.worktrees[&created.id]).name
        };
        let before = Daemon::plain_names(&daemon.lock());
        {
            let mut inner = daemon.lock();
            let pane = inner.panes.values_mut().find(|p| p.row.worktree_id == created.id).unwrap();
            pane.row.cwd = canonical(&scratch);
        }
        assert_eq!(name(&daemon), "scratch", "the name follows a cd in the first terminal");
        assert_ne!(Daemon::plain_names(&daemon.lock()), before, "the monitor sees the new name");
        let patch = MetadataPatch { display_name: Some(Some("Side stuff".into())), ..MetadataPatch::default() };
        daemon.handle_inner(0, Call::MetadataSet { worktree_id: created.id.clone(), patch }).await.unwrap();
        assert_eq!(name(&daemon), "Side stuff");
        assert!(Daemon::plain_names(&daemon.lock()).is_empty(), "a renamed space stops following");
        daemon.shutdown();
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn an_import_resumes_a_session_in_a_new_tab_of_the_space_of_its_folder() {
        let (dir, repo) = repo_fixture("import");
        let folder = dir.join("notes");
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::create_dir_all(repo.join("src")).unwrap();
        let daemon = Daemon::new(Paths::new(dir.join("data")), no_seams(), Box::new(())).unwrap();
        {
            let mut inner = daemon.lock();
            inner.config.shell = "/bin/sh".into();
            inner.config.agents.insert("claude".into(), AgentCommand { command: "true".into(), args: vec![] });
        }
        daemon.handle(0, Call::RepoAdd { path: repo.clone() }).await.unwrap();
        let import = |folder: &Path, session: &str| Call::SpaceImport { kind: AgentKind::Claude, session_id: session.into(), folder: folder.to_path_buf() };
        let imported = |v: Value| serde_json::from_value::<SpaceImported>(v).unwrap();

        let first = imported(daemon.handle_inner(0, import(&folder, "s-1")).await.unwrap());
        assert!(first.created);
        assert_eq!((first.worktree.kind, first.worktree.path.clone()), (SpaceKind::Loose, canonical(&folder)));
        assert_eq!(first.spawn.agent.as_ref().and_then(|a| a.session_ref.as_deref()), Some("s-1"));
        assert_eq!(first.spawn.tab.title, "Claude", "the agent gets a tab of its own");

        let second = imported(daemon.handle_inner(0, import(&folder, "s-2")).await.unwrap());
        assert!(!second.created, "a loose space at the folder is used again");
        assert_eq!(second.worktree.id, first.worktree.id);
        assert_ne!(second.spawn.tab.id, first.spawn.tab.id);

        let busy = daemon.handle_inner(0, import(&folder, "s-1")).await.unwrap_err();
        assert_eq!(busy.code, ErrorCode::Conflict, "a pane runs s-1");
        let flag = daemon.handle_inner(0, import(&folder, "--yolo")).await.unwrap_err();
        assert_eq!(flag.code, ErrorCode::BadRequest);
        let gone = daemon.handle_inner(0, import(&dir.join("gone"), "s-3")).await.unwrap_err();
        assert!(gone.message.contains("is not a folder"), "{}", gone.message);

        let in_repo = imported(daemon.handle_inner(0, import(&repo.join("src"), "s-4")).await.unwrap());
        assert!(!in_repo.created, "the worktree that holds the folder is the space");
        assert_eq!(in_repo.worktree.path, canonical(&repo));
        assert_eq!(in_repo.spawn.pane.cwd, repo.join("src"), "the agent starts in the folder of the session");
        daemon.shutdown();
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_stored_split_tab_comes_back_as_one_tab_per_pane() {
        let (dir, repo) = repo_fixture("split-to-tabs");
        let daemon = Daemon::new(Paths::new(dir.join("data")), no_seams(), Box::new(())).unwrap();
        daemon.lock().config.shell = "/bin/sh".into();
        daemon.handle_inner(0, Call::RepoAdd { path: repo.clone() }).await.unwrap();
        let worktree_id = daemon.lock().worktrees.keys().next().unwrap().clone();
        let tab: Tab = serde_json::from_value(daemon.handle_inner(0, Call::TabCreate { worktree_id: worktree_id.clone(), title: Some("work".into()) }).await.unwrap()).unwrap();
        let first = tab.active_pane_id.clone().unwrap();
        {
            let inner = daemon.lock();
            let second = PaneRow { id: "p2".into(), ..inner.panes[&first].row.clone() };
            inner.store.pane_upsert(&second).unwrap();
            let split = LayoutNode::Split { id: "s".into(), direction: SplitDirection::Vertical, ratio: 0.5, first: Box::new(layout::leaf(&first)), second: Box::new(layout::leaf("p2")) };
            inner.store.tab_upsert(&TabRow { layout: split, ..inner.tabs[&tab.id].clone() }).unwrap();
        }
        daemon.shutdown();

        let again = Daemon::new(Paths::new(dir.join("data")), no_seams(), Box::new(())).unwrap();
        again.lock().config.shell = "/bin/sh".into();
        again.restore().unwrap();
        let inner = again.lock();
        let tabs: Vec<Vec<Id>> = inner.tabs.values().filter(|t| t.worktree_id == worktree_id).map(|t| layout::pane_ids(&t.layout)).collect();
        assert!(tabs.contains(&vec![first.clone()]) && tabs.contains(&vec!["p2".to_string()]), "{tabs:?}");
        assert_eq!(inner.panes.get("p2").map(|p| p.row.tab_id.clone()).filter(|t| *t != tab.id).is_some(), true, "the moved pane names its new tab");
        drop(inner);
        again.shutdown();
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_hello_names_the_client_and_its_pane() {
        assert_eq!(client_identity("tomo-app/0.1.0"), (Source::App, None));
        assert_eq!(client_identity("tomo-cli/0.1.0 pane=abc"), (Source::Cli, Some("abc".to_string())));
        assert_eq!(client_identity("tomo-cli/0.1.0 pane="), (Source::Cli, None));
        assert_eq!(client_identity("tomo-peer/0.1.0 host=studio"), (Source::Peer, None));
        assert_eq!(client_identity("something"), (Source::Unknown, None));
    }

    #[test]
    fn a_peer_hello_names_its_host() {
        assert_eq!(hello_host("tomo-peer/0.1.0 host=studio"), Some("studio".to_string()));
        assert_eq!(hello_host("tomo-peer/0.1.0 host="), None);
        assert_eq!(hello_host("tomo-peer/0.1.0"), None);
    }

    #[cfg(feature = "ghostty")]
    #[tokio::test(flavor = "multi_thread")]
    async fn a_desktop_notification_from_a_pane_needs_the_person() {
        let (dir, repo) = repo_fixture("desktop-notification");
        let daemon = Daemon::new(Paths::new(dir.join("data")), no_seams(), Box::new(())).unwrap();
        daemon.handle_inner(0, Call::RepoAdd { path: repo.clone() }).await.unwrap();
        let worktree_id = daemon.lock().worktrees.keys().next().unwrap().clone();
        let pane = |script: &str| {
            let command = Some(vec!["/bin/sh".into(), "-c".into(), format!("sleep 0.5; {script}; echo all-sent; sleep 30")]);
            let spec = PaneCreate { worktree_id: Some(worktree_id.clone()), tab_id: None, cwd: None, command, title: None };
            let daemon = daemon.clone();
            async move { serde_json::from_value::<PaneResult>(daemon.handle_inner(0, Call::PaneCreate(spec)).await.unwrap()).unwrap().pane.id }
        };
        let items_of = |pane_id: &str| daemon.lock().store.attention_list().unwrap().into_iter().filter(|a| a.pane_id.as_deref() == Some(pane_id)).collect::<Vec<_>>();
        let sent = |pane_id: &str| daemon.lock().panes[pane_id].screen.as_ref().is_some_and(|s| s.rows().iter().any(|r| r.contains("all-sent")));

        let deploy = pane(r"printf '\033]777;notify;Deploy;staging is up\007'").await;
        let item = wait_for(|| items_of(&deploy).into_iter().next()).await;
        assert_eq!((item.message.as_str(), item.level), ("Deploy: staging is up", AttentionLevel::Attention));

        let flood = pane(r"i=0; while [ $i -lt 50 ]; do printf '\033]9;step %s\007' $i; i=$((i+1)); done").await;
        wait_for(|| sent(&flood).then_some(())).await;
        assert_eq!(items_of(&flood).len(), 1, "a pane has one unseen notification at most");
        daemon.shutdown();
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_program_that_speaks_osc_7501_gets_its_probe_answered_and_sets_its_agent_state() {
        let (dir, repo) = repo_fixture("program-status");
        let daemon = Daemon::new(Paths::new(dir.join("data")), no_seams(), Box::new(())).unwrap();
        daemon.handle_inner(0, Call::RepoAdd { path: repo.clone() }).await.unwrap();
        let worktree_id = daemon.lock().worktrees.keys().next().unwrap().clone();
        let script = concat!(
            r"stty raw -echo; printf '\033]7501;?\033\\'; head -c 8 > probe.reply; ",
            r"printf '\033]7501;state=working:app=claude-code:msg=QnVpbGRpbmc=\033\\'; sleep 30",
        );
        let command = Some(vec!["/bin/sh".into(), "-c".into(), script.into()]);
        let spec = PaneCreate { worktree_id: Some(worktree_id), tab_id: None, cwd: None, command, title: None };
        let created: PaneResult = serde_json::from_value(daemon.handle_inner(0, Call::PaneCreate(spec)).await.unwrap()).unwrap();

        let reply = wait_for(|| std::fs::read(repo.join("probe.reply")).ok().filter(|r| r.len() == 8)).await;
        assert_eq!(reply, b"\x1b]7501;?");
        let agent = wait_for(|| daemon.lock().agents.get(&created.pane.id).cloned()).await;
        assert_eq!((agent.kind, agent.state, agent.authority), (AgentKind::Claude, AgentState::Working, Authority::Lifecycle));
        assert_eq!(agent.activity.map(|a| a.to_string()), Some("Building".to_string()));
        daemon.shutdown();
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_split_into_a_full_tab_opens_a_new_tab() {
        let (dir, repo) = repo_fixture("split-full-tab");
        std::fs::write(dir.join("data/config.toml"), "max_panes_per_tab = 1\n").unwrap();
        let daemon = Daemon::new(Paths::new(dir.join("data")), no_seams(), Box::new(())).unwrap();
        daemon.lock().config.shell = "/bin/sh".into();
        daemon.handle_inner(0, Call::RepoAdd { path: repo.clone() }).await.unwrap();
        let worktree_id = daemon.lock().worktrees.keys().next().unwrap().clone();
        let spec = PaneCreate { worktree_id: Some(worktree_id.clone()), tab_id: None, cwd: None, command: None, title: None };
        let first: PaneResult = serde_json::from_value(daemon.handle_inner(0, Call::PaneCreate(spec)).await.unwrap()).unwrap();

        let split = Call::PaneSplit { pane_id: first.pane.id.clone(), direction: SplitDirection::Horizontal, command: None };
        let second: PaneResult = serde_json::from_value(daemon.handle_inner(0, split).await.unwrap()).unwrap();

        assert_ne!(second.tab.id, first.tab.id, "the split opened a tab of its own");
        let inner = daemon.lock();
        assert!(inner.tabs.values().filter(|t| t.worktree_id == worktree_id).all(|t| layout::pane_ids(&t.layout).len() == 1));
        drop(inner);
        daemon.shutdown();
        let _ = std::fs::remove_dir_all(&dir);
    }

    async fn wait_for<T>(mut probe: impl FnMut() -> Option<T>) -> T {
        for _ in 0..300 {
            if let Some(v) = probe() {
                return v;
            }
            tokio::time::sleep(std::time::Duration::from_millis(50)).await;
        }
        panic!("gave up after 15 s");
    }

    fn git_in(dir: &Path, args: &[&str]) {
        let out = std::process::Command::new("git").args(["-c", "user.email=t@t", "-c", "user.name=t"]).args(args).current_dir(dir).output().unwrap();
        assert!(out.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&out.stderr));
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_row_copied_from_another_machine_joins_the_worktree_at_its_path() {
        let dir = PathBuf::from(format!("/tmp/tomo-daemon-test-stale-id-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let repo = dir.join("repo");
        std::fs::create_dir_all(&repo).unwrap();
        std::fs::create_dir_all(dir.join("data")).unwrap();
        git_in(&repo, &["init", "-q"]);
        git_in(&repo, &["commit", "-q", "--allow-empty", "-m", "init"]);
        git_in(&repo, &["worktree", "add", "-q", "-b", "feat", "../moriya"]);
        let linked = canonical(&dir.join("moriya"));

        let daemon = Daemon::new(Paths::new(dir.join("data")), no_seams(), Box::new(())).unwrap();
        daemon.handle_inner(0, Call::RepoAdd { path: repo.clone() }).await.unwrap();
        let repo_id = daemon.lock().repos[0].id.clone();

        let stale = path_id(Path::new("/Users/someone-else/Projects/moriya"));
        {
            let mut inner = daemon.lock();
            let row = MetaRow {
                id: stale.clone(),
                repo_id,
                path: linked.clone(),
                gitdir: Some("moriya".into()),
                metadata: WorktreeMetadata { display_name: Some("Moriya".into()), ..Default::default() },
                last_active_ms: None,
                first_seen_ms: Some(1),
                archived_at_ms: None,
                archived_branch: None,
                infra_name: None,
            };
            inner.store.meta_upsert(&row).unwrap();
            let tab = TabRow {
                id: "t1".into(),
                worktree_id: stale.clone(),
                title: "t".into(),
                position: 0,
                layout: LayoutNode::Leaf { pane_id: "p1".into() },
                active_pane_id: None,
                is_active: true,
                pinned: false,
            };
            inner.store.tab_upsert(&tab).unwrap();
            inner.tabs.insert(tab.id.clone(), tab);
        }
        daemon.discover(Summaries::Cached).await.unwrap();

        let inner = daemon.lock();
        let at_path: Vec<&WorktreeState> = inner.worktrees.values().filter(|w| w.path == linked).collect();
        assert_eq!(at_path.len(), 1, "one record per path, not a live one and a ghost: {:?}", at_path.iter().map(|w| &w.id).collect::<Vec<_>>());
        let w = at_path[0];
        assert_eq!(w.id, path_id(&linked));
        assert!(w.exists);
        assert_eq!(w.metadata.display_name.as_deref(), Some("Moriya"), "the name follows the row");
        assert_eq!(inner.tabs["t1"].worktree_id, w.id, "the tab follows the row");
        assert!(inner.store.meta_all().unwrap().iter().all(|m| m.id != stale), "the stale row is gone from the store");
        drop(inner);
        let _ = std::fs::remove_dir_all(&dir);
    }
    #[tokio::test(flavor = "multi_thread")]
    async fn an_archive_finishes_a_tree_that_an_earlier_remove_left_half_deleted() {
        let (dir, repo) = repo_fixture("half-deleted");
        git_in(&repo, &["worktree", "add", "-q", "-b", "feat", "../kashiba"]);
        let daemon = Daemon::new(Paths::new(dir.join("data")), no_seams(), Box::new(())).unwrap();
        daemon.handle_inner(0, Call::RepoAdd { path: repo.clone() }).await.unwrap();
        let id = path_id(&canonical(&dir.join("kashiba")));
        std::fs::remove_file(dir.join("kashiba/.git")).unwrap();
        std::fs::create_dir_all(dir.join("kashiba/apps/web")).unwrap();
        daemon.discover(Summaries::Cached).await.unwrap();

        daemon.handle_inner(0, Call::WorktreeArchive { worktree_id: id.clone(), checkpoint: CheckpointMode::Checkpoint }).await.unwrap();

        assert!(daemon.lock().worktrees[&id].archived_at_ms.is_some());
        assert!(!dir.join("kashiba").exists());
        assert!(git::list_worktrees(&repo).await.unwrap().iter().all(|w| w.path != canonical(&dir.join("kashiba"))));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_discovery_that_still_lists_an_archived_worktree_does_not_restore_it() {
        let (dir, repo) = repo_fixture("stale-list");
        git_in(&repo, &["worktree", "add", "-q", "-b", "feat", "../kashiba"]);
        let daemon = Daemon::new(Paths::new(dir.join("data")), no_seams(), Box::new(())).unwrap();
        daemon.handle_inner(0, Call::RepoAdd { path: repo.clone() }).await.unwrap();
        let path = canonical(&dir.join("kashiba"));
        let id = path_id(&path);
        {
            let inner = daemon.lock();
            let w = inner.worktrees[&id].clone();
            let mut row = Daemon::meta_row_of(&inner, &w, w.metadata.clone());
            row.archived_at_ms = Some(1);
            row.archived_branch = Some("feat".into());
            inner.store.meta_upsert(&row).unwrap();
        }
        std::fs::remove_dir_all(dir.join("kashiba")).unwrap();

        daemon.discover(Summaries::Cached).await.unwrap();

        assert!(git::list_worktrees(&repo).await.unwrap().iter().any(|w| w.path == path), "git still lists it, as a list read before the remove does");
        assert_eq!(daemon.lock().worktrees[&id].archived_at_ms, Some(1));
        assert_eq!(daemon.lock().store.meta_one(&id).unwrap().unwrap().archived_at_ms, Some(1), "the store keeps the mark");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn an_agent_exit_is_dead_only_when_nobody_asked_for_it() {
        assert!(ended_as_asked(Some(0), false));
        assert!(ended_as_asked(Some(130), false), "Ctrl-C");
        assert!(ended_as_asked(Some(143), false), "SIGTERM");
        assert!(ended_as_asked(Some(1), true), "any exit after a Tomo stop");
        assert!(!ended_as_asked(Some(1), false));
        assert!(!ended_as_asked(Some(137), false), "SIGKILL that nobody in Tomo sent");
        assert!(!ended_as_asked(None, false));
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_moved_worktree_keeps_its_row_when_something_writes_to_its_old_path() {
        let (dir, repo) = repo_fixture("moved-back");
        git_in(&repo, &["worktree", "add", "-q", "-b", "feat", "../kagoshima"]);
        let daemon = Daemon::new(Paths::new(dir.join("data")), no_seams(), Box::new(())).unwrap();
        daemon.handle_inner(0, Call::RepoAdd { path: repo.clone() }).await.unwrap();
        let old_id = path_id(&canonical(&dir.join("kagoshima")));
        let patch = MetadataPatch { display_name: Some(Some("Kagoshima".into())), ..MetadataPatch::default() };
        daemon.handle_inner(0, Call::MetadataSet { worktree_id: old_id.clone(), patch }).await.unwrap();
        {
            let mut inner = daemon.lock();
            let tab = TabRow {
                id: "t1".into(),
                worktree_id: old_id.clone(),
                title: "t".into(),
                position: 0,
                layout: LayoutNode::Leaf { pane_id: "p1".into() },
                active_pane_id: None,
                is_active: true,
                pinned: false,
            };
            inner.store.tab_upsert(&tab).unwrap();
            inner.tabs.insert(tab.id.clone(), tab);
        }

        git_in(&repo, &["worktree", "move", "../kagoshima", "../renamed"]);
        std::fs::create_dir_all(dir.join("kagoshima/.claude")).unwrap();
        daemon.discover(Summaries::Cached).await.unwrap();

        let inner = daemon.lock();
        let linked: Vec<&WorktreeState> = inner.worktrees.values().filter(|w| !w.is_main).collect();
        assert_eq!(linked.len(), 1, "one record, not the old name and the new path: {:?}", linked.iter().map(|w| (&w.id, &w.path)).collect::<Vec<_>>());
        let w = linked[0];
        assert_eq!(w.path, canonical(&dir.join("renamed")));
        assert_eq!(w.metadata.display_name.as_deref(), Some("Kagoshima"), "the name follows the move");
        assert_eq!(inner.tabs["t1"].worktree_id, w.id, "the tab follows the move");
        drop(inner);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_window_that_hides_slows_the_polls_only_when_no_other_window_shows() {
        let dir = std::path::PathBuf::from(format!("/tmp/tomo-visible-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("data")).unwrap();
        let daemon = Daemon::new(crate::config::Paths::new(dir.join("data")), no_seams(), Box::new(())).unwrap();
        for id in [1, 2] {
            let (tx, _rx) = mpsc::unbounded_channel();
            daemon.lock().clients.insert(id, Client::new(tx));
        }
        assert!(!daemon.lock().watched(), "no client subscribed");
        daemon.subscribe(1).unwrap();
        assert!(daemon.lock().watched(), "a client that never says counts as shown");
        daemon.handle(1, Call::ClientVisible { visible: false }).await.unwrap();
        assert!(!daemon.lock().watched());
        daemon.subscribe(2).unwrap();
        assert!(daemon.lock().watched(), "the second window shows");
        daemon.handle(2, Call::ClientVisible { visible: false }).await.unwrap();
        assert!(!daemon.lock().watched());
        daemon.handle(1, Call::ClientVisible { visible: true }).await.unwrap();
        assert!(daemon.lock().watched());
        daemon.shutdown();
        let _ = std::fs::remove_dir_all(&dir);
    }
}
