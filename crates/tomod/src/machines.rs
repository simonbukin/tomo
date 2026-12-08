//! Other machines that this daemon reaches over SSH: one line per machine, the mirror of its state, and the calls
//! that go down the line. See docs/machines.md.

use crate::daemon::{err, Daemon, Inner, CLEAR_BEFORE_REPAINT};
use crate::remote::{self, Effect, Mirror, Relay};
use crate::wire;
use anyhow::{Context, Result};
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::os::unix::fs::DirBuilderExt;
use std::path::Path;
use std::process::Stdio;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::io::{AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::sync::{mpsc, oneshot, Notify};
use tomo_proto::*;

const MACHINE_ID_FILE: &str = "machine-id";

/// The file holds the id, then the host key that it was made on. A data folder that Migration Assistant or a backup
/// copied to another host keeps the old id there, so the other host makes its own.
pub fn machine_id(data_dir: &Path) -> Result<String> {
    machine_id_for(data_dir, &host_key())
}

fn machine_id_for(data_dir: &Path, host: &str) -> Result<String> {
    let file = data_dir.join(MACHINE_ID_FILE);
    let text = std::fs::read_to_string(&file).unwrap_or_default();
    let mut lines = text.lines().map(str::trim);
    let (kept, kept_host) = (lines.next().unwrap_or(""), lines.next().unwrap_or(""));
    let id = match (kept, kept_host) {
        ("", _) => uuid::Uuid::new_v4().simple().to_string(),
        (id, "") => id.to_string(),
        (id, h) if h == host => return Ok(id.to_string()),
        _ => uuid::Uuid::new_v4().simple().to_string(),
    };
    std::fs::write(&file, format!("{id}\n{host}\n")).with_context(|| format!("write {}", file.display()))?;
    Ok(id)
}

/// The hardware UUID of a Mac, the systemd machine id on Linux, else the host name.
fn host_key() -> String {
    let from_ioreg = || {
        let out = std::process::Command::new("ioreg").args(["-rd1", "-c", "IOPlatformExpertDevice"]).output().ok()?;
        let text = String::from_utf8_lossy(&out.stdout).into_owned();
        let line = text.lines().find(|l| l.contains("\"IOPlatformUUID\""))?;
        line.rsplit('"').nth(1).map(str::to_string)
    };
    let from_etc = || std::fs::read_to_string("/etc/machine-id").ok().map(|s| s.trim().to_string());
    let key = if cfg!(target_os = "macos") { from_ioreg() } else { from_etc() };
    key.filter(|k| !k.is_empty()).unwrap_or_else(host_name)
}

pub fn host_name() -> String {
    let mut buf = [0u8; 256];
    let len = match unsafe { libc::gethostname(buf.as_mut_ptr().cast(), buf.len()) } {
        0 => buf.iter().position(|&b| b == 0).unwrap_or(buf.len()),
        _ => 0,
    };
    let name = String::from_utf8_lossy(&buf[..len]).into_owned();
    name.strip_suffix(".local").map(str::to_string).unwrap_or(name)
}


const MACHINES_KEY: &str = "machines";

const HELLO_TIMEOUT: Duration = Duration::from_secs(40);
/// The heartbeat: the daemon there sees a live peer (see `server.rs`), and its answer gives the round trip.
const PEER_HEARTBEAT: Duration = Duration::from_secs(15);
/// SSH keepalives find a dead line. This limit finds a daemon that does not answer on a live line. A subscribed
/// line gets system stats every few seconds, so a quiet line is a stuck one.
fn silence_limit() -> Duration {
    std::env::var("TOMO_MACHINE_SILENCE_MS").ok().and_then(|v| v.parse().ok()).map_or(Duration::from_secs(45), Duration::from_millis)
}
const CALL_TIMEOUT: Duration = Duration::from_secs(600);
const REDIAL_AFTER_DROP: Duration = Duration::from_millis(250);
/// The weight of a new round trip in the smoothed value. TCP uses 1/8 (RFC 6298), but it measures far more often
/// than once in 15 s.
const RTT_GAIN: f64 = 0.25;
/// A smaller change of the smoothed round trip does not go to the clients, so a noisy line does not send an event
/// for each heartbeat.
const RTT_TELL_SHARE: f64 = 0.2;
/// A line that stayed up this long starts the backoff again from the start.
const STABLE_AFTER: Duration = Duration::from_secs(30);

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MachineRow {
    pub name: String,
    pub target: String,
    /// The id that the machine gave at its first hello.
    #[serde(default, deserialize_with = "blank_is_none")]
    pub machine_id: Option<String>,
}

fn blank_is_none<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<String>, D::Error> {
    Ok(Option::<String>::deserialize(d)?.filter(|s| !s.is_empty()))
}

/// The supervisor of a machine that was removed, or removed and added again, stops when it sees this.
#[derive(Debug)]
struct Removed;

pub struct Remote {
    pub row: MachineRow,
    pub machine: Machine,
    pub mirror: Mirror,
    line: Option<mpsc::UnboundedSender<String>>,
    next_id: u64,
    pending: HashMap<u64, oneshot::Sender<Result<Value, RpcError>>>,
    wake: Arc<Notify>,
    generation: u64,
    /// The searches that went down this line, by the query id there.
    searches: HashMap<u64, PeerSearch>,
    /// The heartbeat that waits for its answer: its call id on the line and when it went.
    ping: Option<(u64, Instant)>,
    /// The smoothed round trip of this line, in milliseconds.
    srtt: Option<f64>,
    /// The session of the daemon there, from its last hello.
    session: Option<Id>,
    /// The output offset there after the last output that this side relayed, for each attached pane. A redial to the
    /// same session resumes from it.
    offsets: HashMap<Id, u64>,
    /// The `pane_attach` calls on the line that wait for their answer, by call id. The line can carry live output of
    /// the pane before the paint, and the screens here are clear, so that output is no resume point.
    painting: HashMap<u64, Id>,
}

/// The features that this side of a line takes and uses. `TOMO_LINE_FEATURES` (a comma list, empty for none) acts as
/// an older Tomo, for tests.
fn line_features() -> Vec<String> {
    match std::env::var("TOMO_LINE_FEATURES") {
        Ok(list) => list.split(',').map(str::trim).filter(|f| !f.is_empty()).map(str::to_string).collect(),
        Err(_) => [FEATURE_RESUME, FEATURE_BINARY_OUTPUT, FEATURE_ZSTD].map(str::to_string).to_vec(),
    }
}

/// The answer of a daemon to the features in a hello: the ones that it also has. zstd is only for binary frames.
pub fn agreed_features(asked: &[String]) -> Vec<String> {
    let known = line_features();
    let both: Vec<String> = asked.iter().filter(|f| known.contains(f)).cloned().collect();
    let binary = both.iter().any(|f| f == FEATURE_BINARY_OUTPUT);
    both.into_iter().filter(|f| binary || f != FEATURE_ZSTD).collect()
}

pub fn packing(agreed: &[String]) -> Option<wire::Packing> {
    let has = |feature: &str| agreed.iter().any(|f| f == feature);
    has(FEATURE_BINARY_OUTPUT).then(|| if has(FEATURE_ZSTD) { wire::Packing::Zstd } else { wire::Packing::Raw })
}

/// A search of a client here that went down a line: the client, its own query id, and the sources that did not
/// send their last frame yet.
#[derive(Debug, Clone, PartialEq, Eq)]
struct PeerSearch {
    client: u64,
    asked: u64,
    waiting: Vec<SearchSource>,
}

const ALL_SOURCES: [SearchSource; 4] = [SearchSource::File, SearchSource::Terminal, SearchSource::Session, SearchSource::Activity];

/// The last frame of each source that a search still waits for. A search that ends without its last frames (an
/// error answer, a closed line, or a newer search on the line) gets these, so the client stops its wait.
fn closing_frames(name: &str, search: &PeerSearch) -> Vec<Event> {
    search
        .waiting
        .iter()
        .map(|&source| Event::SearchResults { query_id: search.asked, source, hits: vec![], total: 0, done: true, machine: Some(name.to_string()) })
        .collect()
}

fn send_event(inner: &Inner, client: u64, event: Event) {
    let (Some(c), Ok(text)) = (inner.clients.get(&client), serde_json::to_string(&Frame::Event { seq: 0, event })) else { return };
    c.send(text);
}

fn close_searches(inner: &Inner, name: &str, searches: impl IntoIterator<Item = PeerSearch>) {
    for search in searches {
        for event in closing_frames(name, &search) {
            send_event(inner, search.client, event);
        }
    }
}

fn load_rows(inner: &Inner) -> Vec<MachineRow> {
    inner.store.kv_get(MACHINES_KEY).ok().flatten().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default()
}

fn save_rows(inner: &Inner) -> Result<(), RpcError> {
    let rows: Vec<&MachineRow> = inner.remotes.values().map(|r| &r.row).collect();
    let text = serde_json::to_string(&rows).map_err(|e| err(ErrorCode::Internal, e.to_string()))?;
    inner.store.kv_set(MACHINES_KEY, &text).map_err(crate::daemon::internal)
}

pub fn views(inner: &Inner) -> Vec<Machine> {
    inner.remotes.values().map(|r| r.machine.clone()).collect()
}

fn emit_machines(inner: &mut Inner) {
    let machines = views(inner);
    Daemon::emit(inner, Event::MachinesChanged { machines });
}

fn new_remote(row: MachineRow, generation: u64) -> Remote {
    let machine = Machine { name: row.name.clone(), target: row.target.clone(), state: MachineState::Connecting, problem: None, host_name: None, version: None, rtt_ms: None };
    Remote {
        row,
        machine,
        mirror: Mirror::default(),
        line: None,
        next_id: 100,
        pending: HashMap::new(),
        wake: Arc::new(Notify::new()),
        generation,
        searches: HashMap::new(),
        ping: None,
        srtt: None,
        session: None,
        offsets: HashMap::new(),
        painting: HashMap::new(),
    }
}

pub fn start(daemon: &Arc<Daemon>) {
    let rows = load_rows(&daemon.lock());
    let names: Vec<String> = rows.iter().map(|r| r.name.clone()).collect();
    crate::ports::load(&mut daemon.lock(), &names);
    for row in rows {
        spawn_remote(daemon, row);
    }
}

fn spawn_remote(daemon: &Arc<Daemon>, row: MachineRow) {
    let name = row.name.clone();
    let generation = {
        let mut inner = daemon.lock();
        inner.machine_generation += 1;
        let generation = inner.machine_generation;
        inner.remotes.insert(name.clone(), new_remote(row, generation));
        generation
    };
    tokio::spawn(supervise(daemon.clone(), name, generation));
}

pub fn add(daemon: &Arc<Daemon>, name: String, target: String) -> Result<Value, RpcError> {
    let (name, target) = (name.trim().to_string(), target.trim().to_string());
    if !valid_machine_name(&name) {
        return Err(err(ErrorCode::BadRequest, "a machine name has 1 to 32 lowercase letters, digits or dashes, and does not start with a dash"));
    }
    if target.is_empty() || target.starts_with('-') || target.chars().any(char::is_whitespace) {
        return Err(err(ErrorCode::BadRequest, "the target is an SSH destination such as me@studio"));
    }
    if daemon.lock().remotes.contains_key(&name) {
        return Err(err(ErrorCode::Conflict, format!("a machine named {name} exists")));
    }
    spawn_remote(daemon, MachineRow { name: name.clone(), target, machine_id: None });
    let mut inner = daemon.lock();
    save_rows(&inner)?;
    emit_machines(&mut inner);
    let machine = inner.remotes.get(&name).map(|r| r.machine.clone()).ok_or_else(|| err(ErrorCode::NotFound, format!("{name} was removed")))?;
    crate::daemon::ok(machine)
}

pub fn remove(daemon: &Arc<Daemon>, name: &str) -> Result<Value, RpcError> {
    let mut inner = daemon.lock();
    if inner.remotes.contains_key(name) {
        crate::ports::machine_removed(daemon, &mut inner, name);
    }
    let gone = inner.remotes.remove(name).ok_or_else(|| err(ErrorCode::NotFound, format!("no machine named {name}")))?;
    gone.wake.notify_one();
    fail_pending(gone.pending, name);
    close_searches(&inner, name, gone.searches.into_values());
    save_rows(&inner)?;
    for event in gone.mirror.replace_events(&Mirror::default()) {
        emit_remote(&mut inner, event);
    }
    emit_lists(&mut inner);
    emit_machines(&mut inner);
    Ok(Value::Null)
}

pub fn dial(daemon: &Arc<Daemon>, name: &str) -> Result<Value, RpcError> {
    let inner = daemon.lock();
    let r = inner.remotes.get(name).ok_or_else(|| err(ErrorCode::NotFound, format!("no machine named {name}")))?;
    r.wake.notify_one();
    Ok(Value::Null)
}

fn fail_pending(pending: HashMap<u64, oneshot::Sender<Result<Value, RpcError>>>, name: &str) {
    for (_, tx) in pending {
        let _ = tx.send(Err(err(ErrorCode::Io, format!("the line to {name} closed"))));
    }
}

fn emit_remote(inner: &mut Inner, event: Event) {
    let frame = match event {
        Event::PaneOutput { pane_id, data_base64, offset } => {
            let frame = Frame::Event { seq: 0, event: Event::PaneOutput { pane_id: pane_id.clone(), data_base64, offset } };
            let Ok(text) = serde_json::to_string(&frame) else { return };
            for c in inner.clients.values().filter(|c| !c.is_peer() && c.attached.contains(&pane_id)) {
                c.send(text.clone());
            }
            return;
        }
        event => {
            inner.seq += 1;
            Frame::Event { seq: inner.seq, event }
        }
    };
    let Ok(text) = serde_json::to_string(&frame) else { return };
    for c in inner.clients.values().filter(|c| c.subscribed && !c.is_peer()) {
        c.send(text.clone());
    }
}

/// Sends a list that holds the things of every machine again. A peer does not get it: the lists of this machine did
/// not change, and a peer that gets a list sends its own back, again and again.
fn emit_list(inner: &mut Inner, effect: &Effect) {
    let event = match effect {
        Effect::Repos => Event::ReposChanged { repos: Daemon::repo_views(inner) },
        Effect::Worktrees => Event::WorktreesChanged { worktrees: Daemon::worktree_views(inner) },
        Effect::Resources => Event::Resources { worktrees: inner.resources.clone() },
        Effect::Forward(_) => return,
    };
    let event = merged(inner, &event).unwrap_or(event);
    emit_remote(inner, event);
}

fn emit_lists(inner: &mut Inner) {
    for effect in [Effect::Repos, Effect::Worktrees, Effect::Resources] {
        emit_list(inner, &effect);
    }
}

/// For an event that carries a whole list.
pub fn merged(inner: &Inner, event: &Event) -> Option<Event> {
    if inner.remotes.is_empty() {
        return None;
    }
    let mirrors = || inner.remotes.values().map(|r| &r.mirror);
    match event {
        Event::ReposChanged { repos } => Some(Event::ReposChanged { repos: repos.iter().cloned().chain(mirrors().flat_map(|m| m.repos.clone())).collect() }),
        Event::WorktreesChanged { worktrees } => {
            Some(Event::WorktreesChanged { worktrees: worktrees.iter().cloned().chain(mirrors().flat_map(|m| m.worktrees.clone())).collect() })
        }
        Event::Resources { worktrees } => Some(Event::Resources { worktrees: worktrees.iter().cloned().chain(mirrors().flat_map(|m| m.resources.clone())).collect() }),
        _ => None,
    }
}

pub fn mirrored_addons(inner: &Inner) -> Vec<&Value> {
    inner.remotes.values().map(|r| &r.mirror.addons).collect()
}

pub fn merge_snapshot(inner: &Inner, mut s: Snapshot) -> Snapshot {
    for m in inner.remotes.values().map(|r| &r.mirror) {
        s.core.repos.extend(m.repos.iter().cloned());
        s.core.worktrees.extend(m.worktrees.iter().cloned());
        s.core.tabs.extend(m.tabs.iter().cloned());
        s.core.panes.extend(m.panes.iter().cloned());
        s.core.agents.extend(m.agents.iter().cloned());
        s.core.attention.extend(m.attention.iter().cloned());
        s.core.resources.extend(m.resources.iter().cloned());
    }
    s.core.machines = views(inner);
    s
}

pub fn merge_list(inner: &Inner, call: &Call, local: Value) -> Value {
    let Value::Array(mut items) = local else { return local };
    for m in inner.remotes.values().map(|r| &r.mirror) {
        let extra = match call {
            Call::RepoList => serde_json::to_value(&m.repos),
            Call::WorktreeList => serde_json::to_value(&m.worktrees),
            Call::AgentList { worktree_id: None } => serde_json::to_value(&m.agents),
            Call::PaneList { worktree_id: None } => serde_json::to_value(&m.panes),
            _ => Ok(Value::Null),
        };
        if let Ok(Value::Array(more)) = extra {
            items.extend(more);
        }
    }
    Value::Array(items)
}

pub enum Route {
    Here,
    /// `call` is JSON as the daemon of `machine` reads it, still with the prefixes of this side.
    There { machine: String, call: Value },
    Refused(RpcError),
}

/// What `route` needs from the state, taken under the lock. The route itself runs after the lock.
pub struct RouteView {
    peer: bool,
    machines: Vec<String>,
}

pub fn route_view(inner: &Inner, client_id: u64) -> RouteView {
    RouteView { peer: inner.clients.get(&client_id).is_some_and(|c| c.is_peer()), machines: inner.remotes.keys().cloned().collect() }
}

pub fn route(view: &RouteView, call: &Call) -> Route {
    let peer = view.peer;
    if let Call::OnMachine { machine, call } = call {
        if peer {
            return Route::Refused(err(ErrorCode::BadRequest, "a peer machine gets the things of this machine only"));
        }
        if matches!(**call, Call::Hello { .. } | Call::Subscribe | Call::OnMachine { .. }) {
            return Route::Refused(err(ErrorCode::BadRequest, "the line to a machine has its own hello and subscribe"));
        }
        if !view.machines.contains(machine) {
            return Route::Refused(err(ErrorCode::NotFound, format!("no machine named {machine}")));
        }
        return match serde_json::to_value(call) {
            Ok(call) => Route::There { machine: machine.clone(), call },
            Err(e) => Route::Refused(err(ErrorCode::BadRequest, e.to_string())),
        };
    }
    // A search names the worktree on screen only to rank its files first. It goes to every machine
    // (`search_everywhere`), not to the machine of that worktree.
    // A forward runs on this machine: it listens here, on the line to the machine of the space.
    if peer || view.machines.is_empty() || matches!(call, Call::Search { .. } | Call::PortForward { .. } | Call::PortUnforward { .. }) {
        return Route::Here;
    }
    let Ok(v) = serde_json::to_value(call) else { return Route::Here };
    let known: Vec<&str> = view.machines.iter().map(String::as_str).collect();
    match remote::machines_named(&v, &known).as_slice() {
        [] => Route::Here,
        [one] => Route::There { machine: one.clone(), call: v },
        _ => Route::Refused(err(ErrorCode::BadRequest, "one call cannot reach two machines")),
    }
}

/// `None` for a call that this daemon answers itself.
pub fn send_routed(daemon: &Daemon, client_id: u64, route: Route) -> Option<Result<Sent, RpcError>> {
    match route {
        Route::Here => None,
        Route::There { machine, call } => Some(send(daemon, client_id, &machine, call)),
        Route::Refused(e) => Some(Err(e)),
    }
}

pub enum Sent {
    Here(Value),
    There { machine: String, rx: oneshot::Receiver<Result<Value, RpcError>> },
}

/// Puts a call on the line of `machine` at once, so the calls of one client go in the order that it sent them;
/// `answer` waits for the reply apart from the client's other calls.
pub fn send(daemon: &Daemon, client_id: u64, machine: &str, mut call: Value) -> Result<Sent, RpcError> {
    let mut inner = daemon.lock();
    remote::strip_ids(&mut call, machine);
    if track_attach(&mut inner, client_id, machine, &call) == Attach::AnswerHere {
        return Ok(Sent::Here(Value::Null));
    }
    let r = inner.remotes.get_mut(machine).ok_or_else(|| err(ErrorCode::NotFound, format!("no machine named {machine}")))?;
    let line = r.line.clone().ok_or_else(|| err(ErrorCode::Io, format!("{machine} is not connected: {}", state_text(&r.machine))))?;
    r.next_id += 1;
    let id = r.next_id;
    call["id"] = json!(id);
    if let (Some("pane_attach"), Some(pane_id)) = (call["method"].as_str(), call["params"]["pane_id"].as_str()) {
        r.painting.insert(id, format!("{machine}{MACHINE_SEP}{pane_id}"));
    }
    let (tx, rx) = oneshot::channel();
    r.pending.insert(id, tx);
    let _ = line.send(call.to_string());
    Ok(Sent::There { machine: machine.to_string(), rx })
}

pub fn send_unanswered(inner: &mut Inner, machine: &str, call: &Call) {
    let Some(r) = inner.remotes.get_mut(machine) else { return };
    let (Some(line), Ok(mut call)) = (r.line.clone(), serde_json::to_value(call)) else { return };
    r.next_id += 1;
    call["id"] = json!(r.next_id);
    let _ = line.send(call.to_string());
}

pub async fn answer(sent: Result<Sent, RpcError>) -> Result<Value, RpcError> {
    let (machine, rx) = match sent? {
        Sent::Here(v) => return Ok(v),
        Sent::There { machine, rx } => (machine, rx),
    };
    match tokio::time::timeout(CALL_TIMEOUT, rx).await {
        Ok(Ok(answer)) => answer,
        Ok(Err(_)) => Err(err(ErrorCode::Io, format!("the line to {machine} closed"))),
        Err(_) => Err(err(ErrorCode::Io, format!("{machine} did not answer in {} s", CALL_TIMEOUT.as_secs()))),
    }
}

#[derive(Debug, PartialEq, Eq)]
enum Attach {
    GoDown,
    /// A detach while another client here still shows the pane: the daemon there must still send its output.
    AnswerHere,
}

/// Pane output of a remote pane goes to the clients that attached it here; the remote daemon sees one client.
///
/// An attach or a detach here ends the resume point of the pane. An attach that goes down now gets a paint and a new
/// point. An attach while the line is down must get a paint after the redial: its client does not show the output.
fn track_attach(inner: &mut Inner, client_id: u64, machine: &str, call: &Value) -> Attach {
    let Some(pane) = call["params"]["pane_id"].as_str().map(|p| format!("{machine}{MACHINE_SEP}{p}")) else { return Attach::GoDown };
    let attach = match call["method"].as_str() {
        Some("pane_attach") => true,
        Some("pane_detach") => false,
        _ => return Attach::GoDown,
    };
    if let Some(r) = inner.remotes.get_mut(machine) {
        r.offsets.remove(&pane);
    }
    let shown = inner.clients.iter().any(|(id, c)| *id != client_id && c.attached.contains(&pane));
    if let Some(c) = inner.clients.get_mut(&client_id) {
        match attach {
            true => c.attached.insert(pane.clone()),
            false => c.attached.remove(&pane),
        };
    }
    if attach && shown {
        emit_remote(inner, Event::PaneOutput { pane_id: pane.clone(), data_base64: B64.encode(CLEAR_BEFORE_REPAINT), offset: None });
    }
    match attach || !inner.clients.values().any(|c| c.attached.contains(&pane)) {
        true => Attach::GoDown,
        false => Attach::AnswerHere,
    }
}

/// Called after a client left: the remote panes that no client here shows any more stop their output there.
pub fn client_gone(inner: &mut Inner, attached: &std::collections::HashSet<Id>) {
    let orphans: Vec<Id> = attached.iter().filter(|p| machine_of(p).is_some() && !inner.clients.values().any(|c| c.attached.contains(*p))).cloned().collect();
    for pane in orphans {
        let Some((machine, pane_id)) = pane.split_once(MACHINE_SEP) else { continue };
        let Some(r) = inner.remotes.get_mut(machine) else { continue };
        r.offsets.remove(&pane);
        let Some(line) = r.line.clone() else { continue };
        r.next_id += 1;
        let _ = line.send(json!({ "id": r.next_id, "method": "pane_detach", "params": { "pane_id": pane_id } }).to_string());
    }
}

/// Sends a search of a client here to every machine that is connected, and gives the names of those machines. The
/// search skips a machine that is down. The machine sends its hits to the line, and `take_frame` gives them to the
/// client that searched. Each search has a new query id on the line, so the searches of two clients here do not
/// mix there. The daemon there drops the older search of the line, as it does for one client, so the older search
/// of another client here gets its last frames now.
pub fn search_everywhere(inner: &mut Inner, client_id: u64, call: &Call) -> Vec<String> {
    let Call::Search { query_id, query, sources, limit, worktree_id } = call else { return vec![] };
    let waiting = sources.clone().unwrap_or_else(|| ALL_SOURCES.to_vec());
    let mut searched = Vec::new();
    let mut replaced = Vec::new();
    for (name, r) in inner.remotes.iter_mut() {
        let Some(line) = r.line.clone() else { continue };
        replaced.extend(r.searches.drain().filter(|(_, s)| s.client != client_id).map(|(_, s)| (name.clone(), s)));
        r.next_id += 1;
        let there = r.next_id;
        r.searches.insert(there, PeerSearch { client: client_id, asked: *query_id, waiting: waiting.clone() });
        let lead = format!("{name}{MACHINE_SEP}");
        let here = worktree_id.as_deref().and_then(|w| w.strip_prefix(&lead));
        let params = json!({ "query_id": there, "query": query, "sources": sources, "limit": limit, "worktree_id": here });
        let _ = line.send(json!({ "id": there, "method": "search", "params": params }).to_string());
        searched.push(name.clone());
    }
    for (name, search) in replaced {
        close_searches(inner, &name, [search]);
    }
    searched
}

/// Gives a frame of hits from a machine to the client here that searched, with its own query id.
fn relay_search(inner: &mut Inner, name: &str, event: Event) {
    let Event::SearchResults { query_id, source, hits, total, done, .. } = event else { return };
    let Some(searches) = inner.remotes.get_mut(name).map(|r| &mut r.searches) else { return };
    let Some(search) = searches.get_mut(&query_id) else { return };
    let (client, asked) = (search.client, search.asked);
    if done {
        search.waiting.retain(|&s| s != source);
        if search.waiting.is_empty() {
            searches.remove(&query_id);
        }
    }
    let hits = hits.into_iter().map(|h| SearchHit { key: format!("{name}{MACHINE_SEP}{}", h.key), ..h }).collect();
    send_event(inner, client, Event::SearchResults { query_id: asked, source, hits, total, done, machine: Some(name.to_string()) });
}

pub fn open_on_machine(daemon: &Daemon, machine: &str, path: &str, line: Option<u32>) -> Result<Value, RpcError> {
    let (target, editor) = {
        let inner = daemon.lock();
        let r = inner.remotes.get(machine).ok_or_else(|| err(ErrorCode::NotFound, format!("no machine named {machine}")))?;
        (r.row.target.clone(), inner.config.editor_command.clone())
    };
    let name = editor.first().map(|p| p.rsplit('/').next().unwrap_or(p).to_string()).unwrap_or_else(|| "the editor".into());
    let argv = crate::features::editor::remote_argv(&editor, &target, path, line)
        .ok_or_else(|| err(ErrorCode::Unsupported, format!("{name} cannot open a file on another machine; VS Code, Cursor and Zed can")))?;
    let home = dirs::home_dir().unwrap_or_else(|| std::path::PathBuf::from("/"));
    crate::features::editor::spawn_detached(&argv, &home).map_err(|e| err(ErrorCode::Io, format!("{name} did not start: {e}")))?;
    Ok(Value::Null)
}

pub fn broadcast(inner: &mut Inner, method: &str) {
    for r in inner.remotes.values_mut() {
        let Some(line) = r.line.clone() else { continue };
        r.next_id += 1;
        let _ = line.send(json!({ "id": r.next_id, "method": method }).to_string());
    }
}

/// A local clear of all attention clears the app, also the items of a machine that the clear cannot reach now.
/// Those items stay there, so they come back here.
pub fn resend_unreached_attention(inner: &mut Inner) {
    let items: Vec<AttentionItem> = inner.remotes.values().filter(|r| r.line.is_none()).flat_map(|r| r.mirror.attention.clone()).collect();
    for item in items {
        emit_remote(inner, Event::AttentionAdded { item });
    }
}

fn state_text(m: &Machine) -> String {
    let state = match m.state {
        MachineState::Connecting => "connecting",
        MachineState::Connected => "connected",
        MachineState::NeedsLogin => "needs login",
        MachineState::NeedsUpdate => "needs update",
        MachineState::Unreachable => "unreachable",
    };
    match &m.problem {
        Some(p) => format!("{state} ({p})"),
        None => state.to_string(),
    }
}

fn retry_override() -> Option<Duration> {
    std::env::var("TOMO_MACHINE_RETRY_MS").ok().and_then(|v| v.parse().ok()).map(Duration::from_millis)
}

/// The wait after `failures` failed dials in a row, 1 or more. `fixed` replaces every wait, for tests.
fn backoff(state: MachineState, failures: u32, fixed: Option<Duration>) -> Duration {
    if let Some(wait) = fixed {
        return wait;
    }
    const STEPS: [u64; 6] = [1, 2, 5, 10, 30, 60];
    match state {
        MachineState::NeedsLogin | MachineState::NeedsUpdate => Duration::from_secs(300),
        _ => Duration::from_secs(STEPS[(failures.saturating_sub(1) as usize).min(STEPS.len() - 1)]),
    }
}

fn smoothed(srtt: Option<f64>, sample_ms: f64) -> f64 {
    srtt.map_or(sample_ms, |s| s + RTT_GAIN * (sample_ms - s))
}

/// Whether the clients must get a new round trip. A change of 1 ms is noise at any size.
fn worth_telling(told: Option<u32>, now: u32) -> bool {
    told.is_none_or(|t| now.abs_diff(t) > 1 && f64::from(now.abs_diff(t)) > RTT_TELL_SHARE * f64::from(t))
}

fn take_rtt(inner: &mut Inner, name: &str, sample: Duration) {
    let Some(r) = inner.remotes.get_mut(name) else { return };
    let srtt = smoothed(r.srtt, sample.as_secs_f64() * 1000.0);
    r.srtt = Some(srtt);
    let now = srtt.round() as u32;
    if worth_telling(r.machine.rtt_ms, now) {
        r.machine.rtt_ms = Some(now);
        emit_machines(inner);
    }
}

/// The heartbeat: a call with an id, so its answer gives the round trip of the line.
fn ping(daemon: &Daemon, name: &str, generation: u64) -> Result<(), Removed> {
    let mut inner = daemon.lock();
    let r = inner.remotes.get_mut(name).filter(|r| r.generation == generation).ok_or(Removed)?;
    let Some(line) = r.line.clone() else { return Ok(()) };
    r.next_id += 1;
    r.ping = Some((r.next_id, Instant::now()));
    let _ = line.send(json!({ "id": r.next_id, "method": "status" }).to_string());
    Ok(())
}

fn set_state(daemon: &Daemon, name: &str, generation: u64, state: MachineState, problem: Option<String>) -> Result<(), Removed> {
    let mut inner = daemon.lock();
    let r = inner.remotes.get_mut(name).filter(|r| r.generation == generation).ok_or(Removed)?;
    if r.machine.state == state && r.machine.problem == problem {
        return Ok(());
    }
    let searches = match state {
        MachineState::Connected => HashMap::new(),
        _ => {
            r.line = None;
            r.ping = None;
            r.painting.clear();
            r.srtt = None;
            r.machine.rtt_ms = None;
            fail_pending(std::mem::take(&mut r.pending), name);
            std::mem::take(&mut r.searches)
        }
    };
    r.machine.state = state;
    r.machine.problem = problem;
    if state != MachineState::Connected {
        crate::ports::line_down(daemon, &mut inner, name);
    }
    close_searches(&inner, name, searches.into_values());
    emit_machines(&mut inner);
    Ok(())
}

async fn supervise(daemon: Arc<Daemon>, name: String, generation: u64) {
    let mut failures = 0u32;
    loop {
        let Some((target, wake)) = daemon.lock().remotes.get(&name).filter(|r| r.generation == generation).map(|r| (r.row.target.clone(), r.wake.clone())) else {
            return;
        };
        if failures == 0 && set_state(&daemon, &name, generation, MachineState::Connecting, None).is_err() {
            return;
        }
        let started = Instant::now();
        let (state, problem) = run_line(&daemon, &name, generation, &target).await;
        tracing::info!("machine {name}: line ended: {problem}");
        let was_up = daemon.lock().remotes.get(&name).is_some_and(|r| r.machine.state == MachineState::Connected);
        if set_state(&daemon, &name, generation, state, Some(problem)).is_err() {
            return;
        }
        let stable = was_up && started.elapsed() > STABLE_AFTER;
        failures = if stable { 0 } else { failures + 1 };
        let wait = if stable { REDIAL_AFTER_DROP } else { backoff(state, failures, retry_override()) };
        tokio::select! {
            _ = tokio::time::sleep(wait) => {}
            _ = wake.notified() => {}
        }
    }
}

/// The ssh options of the line. A forward on an ssh of its own takes them too.
pub const LINE_SSH_OPTIONS: [&str; 9] = ["-T", "-o", "BatchMode=yes", "-o", "ServerAliveInterval=15", "-o", "ServerAliveCountMax=3", "-o", "ConnectTimeout=15"];

fn ssh_command(target: &str, data_dir: &Path) -> tokio::process::Command {
    let ssh = std::env::var("TOMO_SSH").unwrap_or_else(|_| "ssh".into());
    let mut cmd = tokio::process::Command::new(ssh);
    let remote = remote_tomo_command(r#"exec "$T" connect"#);
    cmd.args(LINE_SSH_OPTIONS);
    cmd.args(ssh_share_options(data_dir, target)).args([target, &remote]);
    cmd.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).kill_on_drop(true);
    cmd
}

pub fn classify(stderr: &str, exit: Option<i32>) -> (MachineState, String) {
    let last = stderr.lines().rev().find(|l| !l.trim().is_empty()).unwrap_or("").trim().to_string();
    let login = ["Permission denied", "Host key verification failed", "REMOTE HOST IDENTIFICATION HAS CHANGED", "Too many authentication failures"];
    if login.iter().any(|p| stderr.contains(p)) {
        return (MachineState::NeedsLogin, format!("SSH refused the login: {last}"));
    }
    if exit == Some(127) || stderr.contains("tomo: command not found") || stderr.contains("no such file or directory") {
        return (MachineState::NeedsUpdate, "Tomo is not on that machine".into());
    }
    let why = if last.is_empty() { format!("the line ended (exit {})", exit.map_or("unknown".into(), |c| c.to_string())) } else { last };
    (MachineState::Unreachable, why)
}

/// What the line gave: a JSON line, or the output of a pane from a binary frame.
#[derive(Debug)]
enum Heard {
    Line(String),
    Pane(wire::PaneBytes),
}

type Hearing = mpsc::Receiver<Heard>;

/// Reads the line in a task of its own, so that a wait in `talk` never drops a frame that it read half. The channel
/// closes at the end of the line, and at a frame that this Tomo cannot read.
async fn read_line(stdout: tokio::process::ChildStdout, heard: mpsc::Sender<Heard>) {
    let mut reader = BufReader::with_capacity(1024 * 1024, stdout);
    let Ok(mut unpacker) = wire::Unpacker::new() else { return };
    loop {
        let next = match wire::next_item(&mut reader).await {
            Ok(Some(wire::Item::Line(line))) => Heard::Line(line),
            Ok(Some(wire::Item::Frame { tag, body })) => match unpacker.open(tag, &body) {
                Ok(output) => Heard::Pane(output),
                Err(e) => {
                    tracing::warn!("a pane frame on the line: {e}");
                    return;
                }
            },
            Ok(None) | Err(_) => return,
        };
        if heard.send(next).await.is_err() {
            return;
        }
    }
}

/// The loop skips text that is not a frame, such as a banner that a login profile prints. It keeps the events and
/// pane output that come first: the daemon there sends an event that happens between its snapshot and its answer.
async fn answer_of(hearing: &mut Hearing, id: u64, early: &mut Vec<Heard>) -> Option<Result<Value, RpcError>> {
    while let Some(heard) = hearing.recv().await {
        let frame = match &heard {
            Heard::Line(line) => serde_json::from_str::<Frame>(line).map_err(|_| line.clone()),
            Heard::Pane(_) => {
                early.push(heard);
                continue;
            }
        };
        match frame {
            Ok(Frame::Response { id: rid, result }) if rid == id => return Some(Ok(result)),
            Ok(Frame::Error { id: rid, error }) if rid == id => return Some(Err(error)),
            Ok(Frame::Event { .. }) => early.push(heard),
            Ok(_) => {}
            Err(line) => tracing::debug!("skip a line that is not a frame: {line}"),
        }
    }
    None
}

/// A master that does not answer (its network died, or the Mac slept) would hold every redial until SSH gives up on
/// it. Without its socket, the next dial makes a new master, and the old one ends on its own.
fn forget_shared_connection(data_dir: &Path, target: &str) {
    if let Some(socket) = ssh_control_path(data_dir, target) {
        let _ = std::fs::remove_file(socket);
    }
}

async fn run_line(daemon: &Arc<Daemon>, name: &str, generation: u64, target: &str) -> (MachineState, String) {
    let data_dir = daemon.paths.data_dir.clone();
    if let Err(e) = std::fs::DirBuilder::new().recursive(true).mode(0o700).create(data_dir.join("ssh")) {
        tracing::warn!("make the folder for shared SSH connections: {e}");
    }
    let mut child = match ssh_command(target, &data_dir).spawn() {
        Ok(c) => c,
        Err(e) => return (MachineState::Unreachable, format!("start ssh: {e}")),
    };
    let (Some(mut stdin), Some(stdout), Some(mut stderr)) = (child.stdin.take(), child.stdout.take(), child.stderr.take()) else {
        return (MachineState::Unreachable, "ssh has no pipes".into());
    };
    let stderr_text = Arc::new(std::sync::Mutex::new(String::new()));
    let mut stderr_task = {
        let keep = stderr_text.clone();
        tokio::spawn(async move {
            let mut buf = [0u8; 4096];
            while let Ok(n) = stderr.read(&mut buf).await {
                if n == 0 {
                    break;
                }
                let mut text = keep.lock().unwrap_or_else(|p| p.into_inner());
                text.push_str(&String::from_utf8_lossy(&buf[..n]));
                let cut = text.len().saturating_sub(4096);
                let cut = (cut..text.len()).find(|&i| text.is_char_boundary(i)).unwrap_or(text.len());
                text.drain(..cut);
            }
        })
    };
    let (tx, mut rx) = mpsc::unbounded_channel::<String>();
    let writer = tokio::spawn(async move {
        while let Some(line) = rx.recv().await {
            if stdin.write_all(line.as_bytes()).await.is_err() || stdin.write_all(b"\n").await.is_err() {
                break;
            }
        }
    });
    let (heard, mut hearing) = mpsc::channel(256);
    let reader = tokio::spawn(read_line(stdout, heard));
    let outcome = talk(daemon, name, generation, &tx, &mut hearing).await;
    writer.abort();
    reader.abort();
    drop(hearing);
    let exit = match tokio::time::timeout(Duration::from_secs(2), child.wait()).await {
        Ok(Ok(status)) => status.code(),
        _ => {
            let _ = child.kill().await;
            None
        }
    };
    // A shared master that this ssh started keeps its stderr open for up to 60 s, so the read may not end.
    let _ = tokio::time::timeout(Duration::from_secs(1), &mut stderr_task).await;
    stderr_task.abort();
    let text = stderr_text.lock().unwrap_or_else(|p| p.into_inner()).clone();
    match outcome {
        Ended::Because(state, why) => (state, why),
        Ended::Silent(why) => {
            forget_shared_connection(&data_dir, target);
            (MachineState::Unreachable, why)
        }
        Ended::Early => classify(&text, exit),
    }
}

enum Ended {
    Because(MachineState, String),
    /// The line is open, but nothing came in time.
    Silent(String),
    /// The line closed before the subscribe answer: what SSH printed tells why.
    Early,
}

impl From<Removed> for Ended {
    fn from(_: Removed) -> Self {
        Ended::Because(MachineState::Unreachable, "removed".into())
    }
}

async fn talk(daemon: &Arc<Daemon>, name: &str, generation: u64, tx: &mpsc::UnboundedSender<String>, hearing: &mut Hearing) -> Ended {
    match talk_until_end(daemon, name, generation, tx, hearing).await {
        Ok(never) => match never {},
        Err(ended) => ended,
    }
}

async fn talk_until_end(daemon: &Arc<Daemon>, name: &str, generation: u64, tx: &mpsc::UnboundedSender<String>, hearing: &mut Hearing) -> Result<std::convert::Infallible, Ended> {
    use Ended::{Because, Early, Silent};
    let client = format!("tomo-peer/{} host={}", crate::daemon::VERSION, host_name());
    let _ = tx.send(json!({ "id": 1, "method": "hello", "params": { "protocol": PROTOCOL_VERSION, "client": client, "features": line_features() } }).to_string());
    let mut early = Vec::new();
    let hello = match tokio::time::timeout(HELLO_TIMEOUT, answer_of(hearing, 1, &mut early)).await {
        Err(_) => return Err(Silent(format!("no hello in {} s", HELLO_TIMEOUT.as_secs()))),
        Ok(None) => return Err(Early),
        Ok(Some(Err(e))) if e.code == ErrorCode::Unsupported => return Err(Because(MachineState::NeedsUpdate, e.message)),
        Ok(Some(Err(e))) => return Err(Because(MachineState::Unreachable, e.message)),
        Ok(Some(Ok(v))) => serde_json::from_value::<Hello>(v).map_err(|e| Because(MachineState::NeedsUpdate, format!("a hello this Tomo cannot read: {e}")))?,
    };
    check_identity(daemon, name, generation, &hello).map_err(|problem| Because(MachineState::Unreachable, problem))?;
    let pinged = Instant::now();
    let _ = tx.send(json!({ "id": 3, "method": "status" }).to_string());
    let first_rtt = match tokio::time::timeout(HELLO_TIMEOUT, answer_of(hearing, 3, &mut early)).await {
        Err(_) => return Err(Silent(format!("no status in {} s", HELLO_TIMEOUT.as_secs()))),
        Ok(None) => return Err(Early),
        Ok(Some(_)) => pinged.elapsed(),
    };
    let _ = tx.send(json!({ "id": 2, "method": "subscribe" }).to_string());
    early.clear();
    let snapshot = match tokio::time::timeout(HELLO_TIMEOUT, answer_of(hearing, 2, &mut early)).await {
        Ok(Some(Ok(mut v))) => {
            remote::prefix_ids(&mut v, name);
            let s = serde_json::from_value::<Snapshot>(v.clone()).map_err(|e| Because(MachineState::NeedsUpdate, format!("a snapshot this Tomo cannot read: {e}")))?;
            (s, v)
        }
        Ok(Some(Err(e))) => return Err(Because(MachineState::Unreachable, e.message)),
        Ok(None) => return Err(Early),
        Err(_) => return Err(Silent("no snapshot".into())),
    };
    install(daemon, name, generation, tx, hello, snapshot, first_rtt)?;
    tracing::info!("machine {name}: connected");
    for heard in early {
        take_heard(daemon, name, generation, heard)?;
    }
    let mut heard = Instant::now();
    let mut beat = Instant::now();
    let mut tick = tokio::time::interval(Duration::from_secs(1));
    loop {
        tokio::select! {
            next = hearing.recv() => match next {
                Some(next) => {
                    heard = Instant::now();
                    take_heard(daemon, name, generation, next)?;
                }
                None => return Err(Because(MachineState::Unreachable, "the line closed".into())),
            },
            _ = tick.tick() => {
                if heard.elapsed() > silence_limit() {
                    return Err(Silent(format!("no answer for {} s", silence_limit().as_secs())));
                }
                if beat.elapsed() >= PEER_HEARTBEAT {
                    beat = Instant::now();
                    ping(daemon, name, generation)?;
                    crate::ports::check_endpoints(daemon, name);
                }
            },
        }
    }
}

/// Refuses a redial that reaches another daemon than the first one (a clone, or another host at that address), and
/// a target that reaches this daemon.
fn check_identity(daemon: &Arc<Daemon>, name: &str, generation: u64, hello: &Hello) -> Result<(), String> {
    let mut inner = daemon.lock();
    let answered = hello.machine_id.clone().filter(|id| !id.is_empty());
    if answered.as_deref() == Some(daemon.machine_id.as_str()) {
        return Err("that address is this machine".into());
    }
    let r = inner.remotes.get_mut(name).filter(|r| r.generation == generation).ok_or("removed")?;
    match (&r.row.machine_id, answered) {
        (None, Some(id)) => {
            r.row.machine_id = Some(id);
            let _ = save_rows(&inner);
            Ok(())
        }
        (Some(known), Some(id)) if *known != id => Err(format!("another Tomo answered (id {}); remove the machine and add it again if that is right", short(&id))),
        (Some(_), None) => Err("another Tomo answered (no id); remove the machine and add it again if that is right".into()),
        _ => Ok(()),
    }
}

fn short(id: &str) -> String {
    id.chars().take(8).collect()
}

fn install(
    daemon: &Arc<Daemon>,
    name: &str,
    generation: u64,
    tx: &mpsc::UnboundedSender<String>,
    hello: Hello,
    (snapshot, addons): (Snapshot, Value),
    first_rtt: Duration,
) -> Result<(), Removed> {
    let mut inner = daemon.lock();
    let attached: std::collections::BTreeSet<Id> = inner.clients.values().flat_map(|c| c.attached.iter()).filter(|p| machine_of(p) == Some(name)).cloned().collect();
    let r = inner.remotes.get_mut(name).filter(|r| r.generation == generation).ok_or(Removed)?;
    let same_session = r.session.as_deref() == Some(hello.session_id.as_str()) && hello.features.iter().any(|f| f == FEATURE_RESUME);
    if !same_session {
        r.offsets.clear();
    }
    r.session = Some(hello.session_id.clone());
    let resume_at = |pane: &Id| r.offsets.get(pane).map(|&offset| Resume { session_id: hello.session_id.clone(), offset });
    let attaches: Vec<(Id, Option<Resume>)> = attached.into_iter().map(|pane| {
        let resume = resume_at(&pane);
        (pane, resume)
    }).collect();
    for (pane, _) in attaches.iter().filter(|(_, resume)| resume.is_none()) {
        emit_remote(&mut inner, Event::PaneOutput { pane_id: pane.clone(), data_base64: B64.encode(CLEAR_BEFORE_REPAINT), offset: None });
    }
    let r = inner.remotes.get_mut(name).ok_or(Removed)?;
    let next = Mirror::from_snapshot(snapshot, addons);
    let events = r.mirror.replace_events(&next);
    r.mirror = next;
    r.line = Some(tx.clone());
    r.machine.state = MachineState::Connected;
    r.machine.problem = None;
    r.machine.host_name = hello.machine_name.filter(|h| !h.is_empty());
    r.machine.version = Some(hello.version);
    let rtt = first_rtt.as_secs_f64() * 1000.0;
    r.srtt = Some(rtt);
    r.machine.rtt_ms = Some(rtt.round() as u32);
    let lead = format!("{name}{MACHINE_SEP}");
    for (pane, resume) in attaches {
        r.next_id += 1;
        let pane_id = pane.strip_prefix(&lead).unwrap_or(&pane);
        let call = Call::PaneAttach { pane_id: pane_id.to_string(), resume };
        let mut call = serde_json::to_value(&call).unwrap_or(Value::Null);
        call["id"] = json!(r.next_id);
        let _ = tx.send(call.to_string());
    }
    for event in events {
        emit_remote(&mut inner, event);
    }
    emit_lists(&mut inner);
    emit_machines(&mut inner);
    crate::ports::line_up(daemon, &inner, name);
    Ok(())
}

fn take_heard(daemon: &Arc<Daemon>, name: &str, generation: u64, heard: Heard) -> Result<(), Removed> {
    match heard {
        Heard::Line(line) => take_frame(daemon, name, generation, &line),
        Heard::Pane(output) => {
            let mut inner = daemon.lock();
            inner.remotes.get(name).filter(|r| r.generation == generation).ok_or(Removed)?;
            let pane_id = format!("{name}{MACHINE_SEP}{}", output.pane_id);
            relay_output(&mut inner, name, pane_id, B64.encode(&output.bytes), Some(output.offset));
            Ok(())
        }
    }
}

/// Keeps the offset there for a resume, and sends the output to the clients here that show the pane.
fn relay_output(inner: &mut Inner, name: &str, pane_id: Id, data_base64: String, offset: Option<u64>) {
    if let (Some(r), Some(offset)) = (inner.remotes.get_mut(name), offset) {
        if !r.painting.values().any(|p| *p == pane_id) {
            r.offsets.insert(pane_id.clone(), offset);
        }
    }
    emit_remote(inner, Event::PaneOutput { pane_id, data_base64, offset: None });
}

fn take_frame(daemon: &Arc<Daemon>, name: &str, generation: u64, line: &str) -> Result<(), Removed> {
    let Ok(mut v) = serde_json::from_str::<Value>(line) else { return Ok(()) };
    remote::prefix_ids(&mut v, name);
    let Ok(frame) = serde_json::from_value::<Frame>(v) else { return Ok(()) };
    let mut inner = daemon.lock();
    let r = inner.remotes.get_mut(name).filter(|r| r.generation == generation).ok_or(Removed)?;
    if let (Frame::Response { id, .. } | Frame::Error { id, .. }, Some((ping, sent))) = (&frame, r.ping) {
        if *id == ping {
            r.ping = None;
            take_rtt(&mut inner, name, sent.elapsed());
            return Ok(());
        }
    }
    let r = inner.remotes.get_mut(name).ok_or(Removed)?;
    if let Frame::Response { id, .. } | Frame::Error { id, .. } = &frame {
        r.painting.remove(id);
    }
    match frame {
        Frame::Response { id, result } => {
            if let Some(tx) = r.pending.remove(&id) {
                let _ = tx.send(Ok(result));
            }
        }
        Frame::Error { id, error } => {
            if let Some(tx) = r.pending.remove(&id) {
                let _ = tx.send(Err(error));
            }
            if let Some(search) = r.searches.remove(&id) {
                close_searches(&inner, name, [search]);
            }
        }
        Frame::Event { event: event @ Event::SearchResults { .. }, .. } => relay_search(&mut inner, name, event),
        Frame::Event { event: Event::PeerMessage { to, text, from }, .. } => crate::messages::deliver_or_bounce(daemon, &mut inner, name, to, text, from),
        Frame::Event { event: Event::PaneOutput { pane_id, data_base64, offset }, .. } => relay_output(&mut inner, name, pane_id, data_base64, offset),
        Frame::Event { event, .. } => {
            let addon = daemon.seams.mirror_event.unwrap_or(|_, _| Relay::Forward);
            for effect in r.mirror.apply(event, now_ms(), addon) {
                match effect {
                    Effect::Forward(Event::Notice { level, message }) => emit_remote(&mut inner, Event::Notice { level, message: format!("{name}: {message}") }),
                    Effect::Forward(event) => emit_remote(&mut inner, event),
                    list => emit_list(&mut inner, &list),
                }
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::daemon::Out;

    #[test]
    fn a_machine_id_is_made_once_and_then_kept() {
        let dir = std::env::temp_dir().join(format!("tomo-machine-id-{}", uuid::Uuid::new_v4().simple()));
        std::fs::create_dir_all(&dir).unwrap();
        let first = machine_id(&dir).unwrap();
        assert_eq!(first.len(), 32);
        assert_eq!(machine_id(&dir).unwrap(), first);
        std::fs::write(dir.join(MACHINE_ID_FILE), "  \n").unwrap();
        assert_ne!(machine_id(&dir).unwrap(), first, "a blank file is no id");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_data_folder_copied_to_another_host_gets_a_new_id_there() {
        let dir = std::env::temp_dir().join(format!("tomo-machine-host-{}", uuid::Uuid::new_v4().simple()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join(MACHINE_ID_FILE), "0123abcd\n").unwrap();
        assert_eq!(machine_id_for(&dir, "mac-a").unwrap(), "0123abcd", "an id from before the host key keeps its value");
        assert_eq!(machine_id_for(&dir, "mac-a").unwrap(), "0123abcd");
        let moved = machine_id_for(&dir, "mac-b").unwrap();
        assert_ne!(moved, "0123abcd");
        assert_eq!(machine_id_for(&dir, "mac-b").unwrap(), moved);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_forward_runs_on_this_machine_even_for_a_space_of_another() {
        let view = RouteView { peer: false, machines: vec!["studio".into()] };
        assert!(matches!(route(&view, &Call::PortForward { worktree_id: "studio/w1".into(), port: 5173 }), Route::Here));
        assert!(matches!(route(&view, &Call::PortUnforward { worktree_id: "studio/w1".into(), port: 5173 }), Route::Here));
        assert!(matches!(route(&view, &Call::PaneList { worktree_id: Some("studio/w1".into()) }), Route::There { .. }));
    }

    #[test]
    fn what_ssh_printed_says_why_the_line_failed() {
        let (state, _) = classify("me@studio: Permission denied (publickey).\n", Some(255));
        assert_eq!(state, MachineState::NeedsLogin);
        assert_eq!(classify("Host key verification failed.\n", Some(255)).0, MachineState::NeedsLogin);
        assert_eq!(classify("zsh:1: command not found: tomo\n", Some(127)).0, MachineState::NeedsUpdate);
        let (state, why) = classify("ssh: connect to host studio port 22: Operation timed out\n", Some(255));
        assert_eq!((state, why.as_str()), (MachineState::Unreachable, "ssh: connect to host studio port 22: Operation timed out"));
        assert_eq!(classify("", None).1, "the line ended (exit unknown)");
    }

    #[test]
    fn a_failing_line_waits_longer_each_time_and_a_login_problem_waits_for_a_person() {
        let waits: Vec<u64> = (1..9).map(|n| backoff(MachineState::Unreachable, n, None).as_secs()).collect();
        assert_eq!(waits, [1, 2, 5, 10, 30, 60, 60, 60]);
        assert_eq!(backoff(MachineState::NeedsLogin, 1, None), Duration::from_secs(300));
        assert_eq!(backoff(MachineState::NeedsLogin, 1, Some(Duration::from_millis(5))), Duration::from_millis(5));
    }

    #[test]
    fn a_daemon_agrees_on_the_features_that_both_sides_have_and_zstd_only_with_binary_frames() {
        let asked = |list: &[&str]| agreed_features(&list.iter().map(|f| f.to_string()).collect::<Vec<_>>());
        assert_eq!(asked(&["resume", "binary_output", "zstd", "telepathy"]), ["resume", "binary_output", "zstd"]);
        assert_eq!(asked(&["zstd"]), Vec::<String>::new(), "zstd is for binary frames only");
        assert!(asked(&[]).is_empty(), "an older peer asks for nothing and gets JSON");
        assert_eq!(packing(&asked(&["binary_output", "zstd"])), Some(wire::Packing::Zstd));
        assert_eq!(packing(&asked(&["binary_output"])), Some(wire::Packing::Raw));
        assert_eq!(packing(&asked(&["resume"])), None);
    }

    #[test]
    fn the_round_trip_is_smoothed_and_only_a_real_change_is_told() {
        assert_eq!(smoothed(None, 80.0), 80.0);
        assert_eq!(smoothed(Some(80.0), 40.0), 70.0);
        assert!(worth_telling(None, 0));
        assert!(!worth_telling(Some(100), 119), "less than 20 % is no news");
        assert!(worth_telling(Some(100), 121));
        assert!(worth_telling(Some(100), 79));
        assert!(!worth_telling(Some(2), 3), "1 ms is noise");
        assert!(worth_telling(Some(2), 5));
    }

    fn sent_on(line: &mut mpsc::UnboundedReceiver<String>) -> Vec<Value> {
        std::iter::from_fn(|| line.try_recv().ok()).filter_map(|t| serde_json::from_str(&t).ok()).collect()
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_message_to_a_machine_goes_down_its_line_as_a_delivery() {
        let (daemon, dir) = test_daemon("message-out");
        let mut line = connect(&daemon, "studio", None);
        let _cli = client(&daemon, 1);
        let send = tokio::spawn({
            let daemon = daemon.clone();
            async move { crate::messages::send(&daemon, 1, "studio/client".into(), "hi".into()).await }
        });
        let sent = tokio::time::timeout(Duration::from_secs(5), line.recv()).await.expect("a call on the line").unwrap();
        let sent: Value = serde_json::from_str(&sent).unwrap();
        assert_eq!(sent["method"], "peer_message");
        assert_eq!(sent["params"], json!({ "to": "client", "text": "hi", "from": null }), "a shell outside a pane has no reply address");
        take_frame(&daemon, "studio", 1, &json!({ "id": sent["id"], "result": { "pane_id": "p1" } }).to_string()).unwrap();
        assert_eq!(send.await.unwrap().unwrap(), json!({ "pane_id": "studio/p1" }));
        daemon.shutdown();
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_message_from_a_machine_that_finds_no_agent_here_goes_back_to_its_sender() {
        let (daemon, dir) = test_daemon("message-in");
        let mut line = connect(&daemon, "studio", None);
        let event = Event::PeerMessage { to: "nobody".into(), text: "hi".into(), from: Some(MessageFrom { reply_to: "p9".into(), space: "client".into() }) };
        take_frame(&daemon, "studio", 1, &serde_json::to_string(&Frame::Event { seq: 3, event }).unwrap()).unwrap();
        let sent = sent_on(&mut line);
        assert_eq!(sent.len(), 1, "{sent:?}");
        assert_eq!(sent[0]["method"], "peer_message");
        assert_eq!(sent[0]["params"]["to"], "p9", "the address there, without the machine in front");
        assert_eq!(sent[0]["params"]["from"], Value::Null);
        assert!(sent[0]["params"]["text"].as_str().unwrap().contains("could not deliver your message to nobody"), "{sent:?}");

        let event = Event::PeerMessage { to: "nobody".into(), text: "hi".into(), from: None };
        take_frame(&daemon, "studio", 1, &serde_json::to_string(&Frame::Event { seq: 4, event }).unwrap()).unwrap();
        assert!(sent_on(&mut line).is_empty(), "a message with no reply address cannot go back");
        daemon.shutdown();
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_heartbeat_answer_gives_the_round_trip_and_goes_no_further() {
        let (daemon, dir) = test_daemon("rtt");
        let mut line = connect(&daemon, "studio", None);
        let mut app = client(&daemon, 1);
        daemon.lock().clients.get_mut(&1).unwrap().subscribed = true;
        ping(&daemon, "studio", 1).unwrap();
        let sent: Value = serde_json::from_str(&line.try_recv().unwrap()).unwrap();
        assert_eq!(sent["method"], "status");
        let id = sent["id"].as_u64().unwrap();
        tokio::time::sleep(Duration::from_millis(20)).await;
        take_frame(&daemon, "studio", 1, &json!({ "id": id, "result": {} }).to_string()).unwrap();
        let rtt = daemon.lock().remotes["studio"].machine.rtt_ms.unwrap();
        assert!((20..1000).contains(&rtt), "{rtt}");
        let told: Vec<Frame> = std::iter::from_fn(|| app.try_recv().ok()).filter_map(Out::into_line).map(|t| serde_json::from_str(&t).unwrap()).collect();
        assert!(matches!(told.as_slice(), [Frame::Event { event: Event::MachinesChanged { machines }, .. }] if machines[0].rtt_ms == Some(rtt)), "{told:?}");
        set_state(&daemon, "studio", 1, MachineState::Unreachable, None).unwrap();
        assert_eq!(daemon.lock().remotes["studio"].machine.rtt_ms, None, "a line that is down has no round trip");
        daemon.shutdown();
        let _ = std::fs::remove_dir_all(&dir);
    }

    fn output_frame(pane_id: &str, bytes: &[u8], offset: u64) -> String {
        let event = Event::PaneOutput { pane_id: pane_id.into(), data_base64: B64.encode(bytes), offset: Some(offset) };
        serde_json::to_string(&Frame::Event { seq: 0, event }).unwrap()
    }

    /// The (bytes, offset) of each pane output that a client here got.
    fn outputs(rx: &mut mpsc::UnboundedReceiver<Out>) -> Vec<(Vec<u8>, Option<u64>)> {
        std::iter::from_fn(|| rx.try_recv().ok())
            .filter_map(Out::into_line)
            .filter_map(|text| match serde_json::from_str::<Frame>(&text) {
                Ok(Frame::Event { event: Event::PaneOutput { data_base64, offset, .. }, .. }) => Some((B64.decode(data_base64).unwrap(), offset)),
                _ => None,
            })
            .collect()
    }

    /// The `resume` of each `pane_attach` on the line.
    fn attaches(line: &mut mpsc::UnboundedReceiver<String>) -> Vec<Value> {
        std::iter::from_fn(|| line.try_recv().ok())
            .filter_map(|text| serde_json::from_str::<Value>(&text).ok())
            .filter(|v| v["method"] == "pane_attach")
            .map(|v| v["params"]["resume"].clone())
            .collect()
    }

    async fn redial(daemon: &Arc<Daemon>, session_id: &str, features: &[&str]) -> mpsc::UnboundedReceiver<String> {
        daemon.lock().clients.insert(99, crate::daemon::Client::new(mpsc::unbounded_channel().0));
        let snapshot = daemon.handle(99, Call::Subscribe).await.unwrap();
        daemon.lock().clients.remove(&99);
        let hello = Hello {
            protocol: PROTOCOL_VERSION,
            version: "1".into(),
            daemon_pid: 1,
            session_id: session_id.into(),
            machine_id: None,
            machine_name: None,
            features: features.iter().map(|f| f.to_string()).collect(),
        };
        let (tx, line) = mpsc::unbounded_channel();
        install(daemon, "studio", 1, &tx, hello, (serde_json::from_value(snapshot.clone()).unwrap(), snapshot), Duration::ZERO).unwrap();
        line
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_redial_to_the_same_session_resumes_a_shown_pane_and_else_paints_on_a_clean_terminal() {
        let (daemon, dir) = test_daemon("resume");
        let _line = connect(&daemon, "studio", None);
        let mut app = client(&daemon, 1);
        daemon.lock().clients.get_mut(&1).unwrap().attached.insert("studio/p1".into());
        daemon.lock().remotes.get_mut("studio").unwrap().session = Some("s1".into());
        take_frame(&daemon, "studio", 1, &output_frame("p1", b"hi", 42)).unwrap();
        assert_eq!(outputs(&mut app), [(b"hi".to_vec(), None)], "the offset of the machine stays on the line");

        let mut line = redial(&daemon, "s1", &[FEATURE_RESUME]).await;
        assert_eq!(attaches(&mut line), [json!({ "session_id": "s1", "offset": 42 })]);
        assert!(outputs(&mut app).is_empty(), "a resume does not clear the terminal");

        take_frame(&daemon, "studio", 1, &output_frame("p1", b"more", 46)).unwrap();
        outputs(&mut app);
        let mut line = redial(&daemon, "s2", &[FEATURE_RESUME]).await;
        assert_eq!(attaches(&mut line), [Value::Null], "a new session there has other offsets");
        assert_eq!(outputs(&mut app), [(CLEAR_BEFORE_REPAINT.to_vec(), None)]);

        take_frame(&daemon, "studio", 1, &output_frame("p1", b"x", 7)).unwrap();
        let mut line = redial(&daemon, "s2", &[]).await;
        assert_eq!(attaches(&mut line), [Value::Null], "an older daemon there cannot resume");
        outputs(&mut app);

        take_frame(&daemon, "studio", 1, &output_frame("p1", b"x", 8)).unwrap();
        set_state(&daemon, "studio", 1, MachineState::Unreachable, None).unwrap();
        track_attach(&mut daemon.lock(), 2, "studio", &json!({ "method": "pane_attach", "params": { "pane_id": "p1" } }));
        let mut line = redial(&daemon, "s2", &[FEATURE_RESUME]).await;
        assert_eq!(attaches(&mut line), [Value::Null], "a client that attached while the line was down needs a paint");
        daemon.shutdown();
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn output_before_the_paint_of_an_attach_is_no_resume_point() {
        let (daemon, dir) = test_daemon("paint");
        let mut line = connect(&daemon, "studio", None);
        let (_one, _two) = (client(&daemon, 1), client(&daemon, 2));
        daemon.lock().remotes.get_mut("studio").unwrap().session = Some("s1".into());
        let attach = json!({ "method": "pane_attach", "params": { "pane_id": "studio/p1" } });
        let answer = |id: u64| json!({ "id": id, "result": {} }).to_string();

        let _sent = send(&daemon, 1, "studio", attach.clone()).unwrap();
        let first = sent_id(&mut line);
        take_frame(&daemon, "studio", 1, &output_frame("p1", b"paint", 10)).unwrap();
        take_frame(&daemon, "studio", 1, &answer(first)).unwrap();
        take_frame(&daemon, "studio", 1, &output_frame("p1", b"live", 14)).unwrap();
        let mut redialed = redial(&daemon, "s1", &[FEATURE_RESUME]).await;
        assert_eq!(attaches(&mut redialed), [json!({ "session_id": "s1", "offset": 14 })], "output after the answer is a resume point");

        let _sent = send(&daemon, 2, "studio", attach).unwrap();
        take_frame(&daemon, "studio", 1, &output_frame("p1", b"live", 20)).unwrap();
        let mut redialed = redial(&daemon, "s1", &[FEATURE_RESUME]).await;
        assert_eq!(attaches(&mut redialed), [Value::Null], "the clients here were cleared for a paint that did not come");
        daemon.shutdown();
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_resume_point_of_an_old_session_is_never_used_in_a_new_one() {
        let (daemon, dir) = test_daemon("old-session");
        let _line = connect(&daemon, "studio", None);
        let _app = client(&daemon, 1);
        daemon.lock().clients.get_mut(&1).unwrap().attached.insert("studio/p1".into());
        daemon.lock().remotes.get_mut("studio").unwrap().session = Some("s1".into());
        take_frame(&daemon, "studio", 1, &output_frame("p1", b"x", 5000)).unwrap();
        let mut redialed = redial(&daemon, "s2", &[FEATURE_RESUME]).await;
        assert_eq!(attaches(&mut redialed), [Value::Null]);
        let mut redialed = redial(&daemon, "s2", &[FEATURE_RESUME]).await;
        assert_eq!(attaches(&mut redialed), [Value::Null], "the line dropped again before the paint came");
        daemon.shutdown();
        let _ = std::fs::remove_dir_all(&dir);
    }

    fn test_daemon(name: &str) -> (Arc<Daemon>, std::path::PathBuf) {
        let dir = std::path::PathBuf::from(format!("/tmp/tomo-machines-test-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("data")).unwrap();
        let daemon = Daemon::new(crate::config::Paths::new(dir.join("data")), crate::daemon::tests::no_seams(), Box::new(())).unwrap();
        (daemon, dir)
    }

    fn connect(daemon: &Daemon, name: &str, machine_id: Option<&str>) -> mpsc::UnboundedReceiver<String> {
        let (tx, rx) = mpsc::unbounded_channel();
        let row = MachineRow { name: name.into(), target: format!("me@{name}"), machine_id: machine_id.map(str::to_string) };
        let mut r = new_remote(row, 1);
        r.line = Some(tx);
        r.machine.state = MachineState::Connected;
        daemon.lock().remotes.insert(name.into(), r);
        rx
    }

    fn client(daemon: &Daemon, id: u64) -> mpsc::UnboundedReceiver<Out> {
        let (tx, rx) = mpsc::unbounded_channel();
        daemon.lock().clients.insert(id, crate::daemon::Client::new(tx));
        rx
    }

    fn search(query_id: u64, sources: Option<Vec<SearchSource>>) -> Call {
        Call::Search { query_id, query: "needle".into(), sources, limit: None, worktree_id: None }
    }

    /// The query id on the line of the last search that went down it.
    fn sent_id(line: &mut mpsc::UnboundedReceiver<String>) -> u64 {
        let mut last = None;
        while let Ok(text) = line.try_recv() {
            last = serde_json::from_str::<Value>(&text).ok().and_then(|v| v["id"].as_u64());
        }
        last.expect("a search on the line")
    }

    /// The (query id, source, done) of each search frame that a client got.
    fn frames(rx: &mut mpsc::UnboundedReceiver<Out>) -> Vec<(u64, SearchSource, bool)> {
        std::iter::from_fn(|| rx.try_recv().ok())
            .filter_map(Out::into_line)
            .filter_map(|text| match serde_json::from_str::<Frame>(&text) {
                Ok(Frame::Event { event: Event::SearchResults { query_id, source, done, machine, hits, .. }, .. }) => {
                    assert_eq!(machine.as_deref(), Some("studio"));
                    assert!(hits.is_empty());
                    Some((query_id, source, done))
                }
                _ => None,
            })
            .collect()
    }

    fn results(query_id: u64, source: SearchSource, done: bool) -> String {
        let event = Event::SearchResults { query_id, source, hits: vec![], total: 0, done, machine: None };
        serde_json::to_string(&Frame::Event { seq: 0, event }).unwrap()
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_search_that_a_machine_does_not_finish_gets_its_last_frames_here() {
        let (daemon, dir) = test_daemon("search-close");
        let mut line = connect(&daemon, "studio", None);
        let (mut one, mut two) = (client(&daemon, 1), client(&daemon, 2));
        let both = Some(vec![SearchSource::File, SearchSource::Terminal]);

        assert_eq!(search_everywhere(&mut daemon.lock(), 1, &search(7, both.clone())), ["studio"]);
        let first = sent_id(&mut line);
        take_frame(&daemon, "studio", 1, &results(first, SearchSource::File, true)).unwrap();
        assert_eq!(frames(&mut one), [(7, SearchSource::File, true)]);
        search_everywhere(&mut daemon.lock(), 2, &search(3, both.clone()));
        assert_eq!(frames(&mut one), [(7, SearchSource::Terminal, true)], "a newer search on the line ends the older search of another client");

        let second = sent_id(&mut line);
        take_frame(&daemon, "studio", 1, &json!({ "id": second, "error": { "code": "internal", "message": "no" } }).to_string()).unwrap();
        let mut got = frames(&mut two);
        got.sort_by_key(|f| format!("{f:?}"));
        assert_eq!(got, [(3, SearchSource::File, true), (3, SearchSource::Terminal, true)], "an error answer ends the search");
        assert!(daemon.lock().remotes["studio"].searches.is_empty());

        search_everywhere(&mut daemon.lock(), 1, &search(8, None));
        set_state(&daemon, "studio", 1, MachineState::Unreachable, Some("the line closed".into())).unwrap();
        assert_eq!(frames(&mut one).len(), ALL_SOURCES.len(), "the end of the line ends every source of the search");
        assert!(frames(&mut two).is_empty());

        daemon.shutdown();
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_known_machine_that_answers_without_an_id_is_refused() {
        let (daemon, dir) = test_daemon("identity");
        let hello = |machine_id: Option<&str>| Hello {
            protocol: PROTOCOL_VERSION,
            version: "1".into(),
            daemon_pid: 1,
            session_id: "s".into(),
            machine_id: machine_id.map(str::to_string),
            machine_name: None,
            features: vec![],
        };
        let _line = connect(&daemon, "studio", Some("aaaa1111"));
        assert!(check_identity(&daemon, "studio", 1, &hello(Some("aaaa1111"))).is_ok());
        assert!(check_identity(&daemon, "studio", 1, &hello(None)).unwrap_err().contains("another Tomo answered"));
        assert!(check_identity(&daemon, "studio", 1, &hello(Some("bbbb2222"))).unwrap_err().contains("another Tomo answered"));
        let _fresh = connect(&daemon, "fresh", None);
        assert!(check_identity(&daemon, "fresh", 1, &hello(None)).is_ok(), "a machine without a known id takes an old daemon");
        daemon.shutdown();
        let _ = std::fs::remove_dir_all(&dir);
    }
}
