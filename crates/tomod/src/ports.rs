//! Forwards of a port of another machine to this Mac. A forward goes on the shared SSH connection of the line
//! (`ssh -O forward`), else on an ssh of its own. See docs/machines.md, "Ports".

use crate::daemon::{err, ok, Daemon, Inner};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::future::Future;
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::pin::Pin;
use std::process::Stdio;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::io::AsyncReadExt;
use tokio::sync::oneshot;
use tomo_proto::*;

const STORE_KEY: &str = "port_forwards";
const CONTROL_DEADLINE: Duration = Duration::from_secs(10);
/// An own ssh logs in before it listens. `ConnectTimeout` of the line is 15 s.
const OWN_SSH_DEADLINE: Duration = Duration::from_secs(20);
const OWN_SSH_RETRY: Duration = Duration::from_secs(3);
const PORTS_TO_TRY: u16 = 100;

#[derive(Default)]
pub struct Ports {
    forwards: Vec<Forward>,
    /// One start or stop at a time, so two calls for one port do not open it twice.
    gate: Arc<tokio::sync::Mutex<()>>,
    next_epoch: u64,
}

struct Forward {
    view: PortForward,
    /// A start or a stop takes a new epoch. A start that ends after a newer one undoes its own forward.
    epoch: u64,
    own: Option<OwnSsh>,
}

struct OwnSsh {
    stop: oneshot::Sender<()>,
    pid: Option<u32>,
}

/// What the store keeps of a forward, so a forward comes back after a restart of the daemon.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
struct Kept {
    machine: String,
    worktree_id: Id,
    remote_port: u16,
    local_port: Option<u16>,
}

pub fn local_url(port: u16) -> String {
    format!("http://localhost:{port}")
}

/// The `-L` value. ssh binds the loopback of IPv4 and IPv6 here. `localhost` there reaches a server on `127.0.0.1`
/// and one on `::1`, because sshd tries each address of the name.
fn spec(local: u16, remote: u16) -> String {
    format!("{local}:localhost:{remote}")
}

/// The wanted port when it is free here, else the next free port above it.
pub fn choose_port(wanted: u16, taken: &[u16], free: impl Fn(u16) -> bool) -> Option<u16> {
    (0..PORTS_TO_TRY).filter_map(|step| wanted.checked_add(step)).find(|&p| p != 0 && !taken.contains(&p) && free(p))
}

/// A bind alone is not enough: a socket on all addresses does not stop a bind of `127.0.0.1` on macOS, and the
/// browser can reach that socket on `::1`.
fn is_free(port: u16) -> bool {
    let answers = |addr: &str| addr.parse::<SocketAddr>().is_ok_and(|a| TcpStream::connect_timeout(&a, Duration::from_millis(200)).is_ok());
    let binds = TcpListener::bind(("127.0.0.1", port)).map(drop).is_ok();
    binds && !answers(&format!("127.0.0.1:{port}")) && !answers(&format!("[::1]:{port}"))
}

fn ssh_binary() -> String {
    std::env::var("TOMO_SSH").unwrap_or_else(|_| "ssh".into())
}

fn control_args(control: &Path, op: &str, spec: &str, target: &str) -> Vec<String> {
    let control = control.display().to_string();
    ["-S", &control, "-o", "BatchMode=yes", "-O", op, "-L", spec, target].map(str::to_string).to_vec()
}

/// The options of the line, without its shared connection: this ssh exists because the line shares none.
fn own_args(spec: &str, target: &str) -> Vec<String> {
    let line = crate::machines::LINE_SSH_OPTIONS.iter().copied();
    let own = ["-N", "-o", "ExitOnForwardFailure=yes", "-o", "ControlMaster=no", "-o", "ControlPath=none", "-L", spec, target];
    line.chain(own).map(str::to_string).collect()
}

fn find<'a>(ports: &'a mut Ports, machine: &str, remote_port: u16) -> Option<&'a mut Forward> {
    ports.forwards.iter_mut().find(|f| f.view.machine == machine && f.view.remote_port == remote_port)
}

pub fn views(inner: &Inner) -> Vec<PortForward> {
    inner.ports.forwards.iter().map(|f| f.view.clone()).collect()
}

fn emit(inner: &mut Inner) {
    let forwards = views(inner);
    Daemon::emit(inner, Event::PortsChanged { forwards });
}

fn save(inner: &Inner) {
    let kept: Vec<Kept> = inner
        .ports
        .forwards
        .iter()
        .map(|f| Kept {
            machine: f.view.machine.clone(),
            worktree_id: f.view.worktree_id.clone(),
            remote_port: f.view.remote_port,
            local_port: f.view.local_port,
        })
        .collect();
    let saved = serde_json::to_string(&kept).map_err(anyhow::Error::from).and_then(|text| inner.store.kv_set(STORE_KEY, &text));
    if let Err(e) = saved {
        tracing::warn!("save the port forwards: {e}");
    }
}

fn waiting(k: Kept) -> Forward {
    let view = PortForward {
        machine: k.machine,
        worktree_id: k.worktree_id,
        remote_port: k.remote_port,
        local_port: k.local_port,
        state: ForwardState::Waiting,
        via: None,
        problem: Some("waits for the line".into()),
        url: None,
    };
    Forward { view, epoch: 0, own: None }
}

/// The forwards that the store kept, for the machines that this daemon has. Each waits for the line of its machine.
pub fn load(inner: &mut Inner, machines: &[String]) {
    let text = inner.store.kv_get(STORE_KEY).ok().flatten().unwrap_or_default();
    let kept: Vec<Kept> = serde_json::from_str(&text).unwrap_or_default();
    inner.ports.forwards = kept.into_iter().filter(|k| machines.contains(&k.machine)).map(waiting).collect();
}

struct Plan {
    target: String,
    control: Option<PathBuf>,
    remote_port: u16,
    /// The local port of the last start, which a start after a redial keeps when it can.
    kept_port: Option<u16>,
    taken: Vec<u16>,
    epoch: u64,
}

/// Marks the forward as starting and takes what the start needs. Under the lock.
fn plan(daemon: &Daemon, inner: &mut Inner, machine: &str, remote_port: u16) -> Result<Plan, String> {
    let r = inner.remotes.get(machine).ok_or_else(|| format!("no machine named {machine}"))?;
    if r.machine.state != MachineState::Connected {
        return Err(format!("{machine} is not connected"));
    }
    let target = r.row.target.clone();
    let control = ssh_control_path(&daemon.paths.data_dir, &target).filter(|p| p.exists());
    let taken: Vec<u16> =
        inner.ports.forwards.iter().filter(|f| !(f.view.machine == machine && f.view.remote_port == remote_port)).filter_map(|f| f.view.local_port).collect();
    inner.ports.next_epoch += 1;
    let epoch = inner.ports.next_epoch;
    let f = find(&mut inner.ports, machine, remote_port).ok_or("the forward was stopped")?;
    f.epoch = epoch;
    f.view.state = ForwardState::Starting;
    f.view.problem = None;
    f.view.url = None;
    let kept_port = f.view.local_port;
    emit(inner);
    Ok(Plan { target, control, remote_port, kept_port, taken, epoch })
}

enum Opened {
    Line(u16),
    Ssh { port: u16, child: tokio::process::Child },
}

impl Opened {
    fn port(&self) -> u16 {
        match self {
            Opened::Line(port) | Opened::Ssh { port, .. } => *port,
        }
    }
}

async fn run_control(control: &Path, op: &str, spec: &str, target: &str) -> Result<(), String> {
    let mut command = tokio::process::Command::new(ssh_binary());
    command.args(control_args(control, op, spec, target)).stdin(Stdio::null()).kill_on_drop(true);
    match tokio::time::timeout(CONTROL_DEADLINE, command.output()).await {
        Ok(Ok(out)) if out.status.success() => Ok(()),
        Ok(Ok(out)) => Err(last_line(&String::from_utf8_lossy(&out.stderr)).unwrap_or_else(|| format!("ssh -O {op} failed"))),
        Ok(Err(e)) => Err(format!("start ssh: {e}")),
        Err(_) => Err(format!("ssh -O {op} did not answer in {} s", CONTROL_DEADLINE.as_secs())),
    }
}

fn last_line(text: &str) -> Option<String> {
    text.lines().rev().map(str::trim).find(|l| !l.is_empty()).map(str::to_string)
}

fn answers_here(port: u16) -> bool {
    TcpStream::connect_timeout(&SocketAddr::from(([127, 0, 0, 1], port)), Duration::from_millis(200)).is_ok()
}

/// Starts `ssh -N -L` and waits until it listens here, or ends.
async fn open_own(target: &str, local: u16, remote_port: u16) -> Result<Opened, String> {
    let mut command = tokio::process::Command::new(ssh_binary());
    command.args(own_args(&spec(local, remote_port), target)).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::piped()).kill_on_drop(true);
    let mut child = command.spawn().map_err(|e| format!("start ssh: {e}"))?;
    let started = Instant::now();
    while started.elapsed() < OWN_SSH_DEADLINE {
        if let Ok(Some(status)) = child.try_wait() {
            let mut text = String::new();
            if let Some(mut stderr) = child.stderr.take() {
                let _ = tokio::time::timeout(Duration::from_secs(1), stderr.read_to_string(&mut text)).await;
            }
            return Err(last_line(&text).unwrap_or_else(|| format!("ssh ended ({status})")));
        }
        if tokio::task::spawn_blocking(move || answers_here(local)).await.unwrap_or(false) {
            return Ok(Opened::Ssh { port: local, child });
        }
        tokio::time::sleep(Duration::from_millis(150)).await;
    }
    let _ = child.kill().await;
    Err(format!("ssh did not listen on port {local} in {} s", OWN_SSH_DEADLINE.as_secs()))
}

/// The SSH work of a start, with no lock held.
async fn open(plan: &Plan) -> Result<Opened, String> {
    let Plan { target, control, remote_port, kept_port, taken, .. } = plan;
    let remote_port = *remote_port;
    let wanted = kept_port.unwrap_or(remote_port);
    let taken = taken.clone();
    let local = tokio::task::spawn_blocking(move || choose_port(wanted, &taken, is_free))
        .await
        .ok()
        .flatten()
        .ok_or_else(|| format!("no free port here from {wanted} to {}", wanted.saturating_add(PORTS_TO_TRY - 1)))?;
    let shared = match control {
        Some(control) => run_control(control, "forward", &spec(local, remote_port), target).await,
        None => Err("the line shares no SSH connection".into()),
    };
    match shared {
        Ok(()) => Ok(Opened::Line(local)),
        Err(why) => {
            tracing::info!("port {remote_port}: no forward on the line ({why}); an ssh of its own");
            open_own(target, local, remote_port).await
        }
    }
}

/// Ends a forward that its start no longer owns.
async fn close(target: &str, control: Option<&Path>, remote_port: u16, opened: Opened) {
    match opened {
        Opened::Line(port) => {
            if let Some(control) = control {
                let _ = run_control(control, "cancel", &spec(port, remote_port), target).await;
            }
        }
        Opened::Ssh { mut child, .. } => {
            let _ = child.kill().await;
        }
    }
}

type Boxed = Pin<Box<dyn Future<Output = ()> + Send>>;

/// Waits for the own ssh of a forward. When it ends on its own, the forward waits and starts again.
fn watch_own(daemon: Arc<Daemon>, machine: String, remote_port: u16, epoch: u64, mut child: tokio::process::Child, stop: oneshot::Receiver<()>) -> Boxed {
    Box::pin(async move {
        tokio::select! {
            status = child.wait() => {
                let why = format!("ssh ended ({})", status.map_or_else(|e| e.to_string(), |s| s.to_string()));
                {
                    let mut inner = daemon.lock();
                    let Some(f) = find(&mut inner.ports, &machine, remote_port).filter(|f| f.epoch == epoch) else { return };
                    f.own = None;
                    f.view.state = ForwardState::Waiting;
                    f.view.problem = Some(why);
                    f.view.url = None;
                    emit(&mut inner);
                }
                tokio::time::sleep(OWN_SSH_RETRY).await;
                let again = daemon.lock().ports.forwards.iter().any(|f| f.view.machine == machine && f.view.remote_port == remote_port && f.epoch == epoch);
                if again {
                    let _ = start(daemon, &machine, remote_port).await;
                }
            }
            _ = stop => {
                let _ = child.kill().await;
            }
        }
    })
}

/// A start that a stop or a newer start overtook. Its forward must close.
struct Stale(Opened);

/// Writes the outcome of a start on its forward. Under the lock.
fn record(daemon: &Arc<Daemon>, inner: &mut Inner, machine: &str, plan: &Plan, opened: Result<Opened, String>) -> Result<Result<PortForwarded, String>, Stale> {
    let remote_port = plan.remote_port;
    let current = find(&mut inner.ports, machine, remote_port).filter(|f| f.epoch == plan.epoch);
    let (f, opened) = match (current, opened) {
        (Some(f), Ok(opened)) => (f, opened),
        (Some(f), Err(why)) => {
            f.view.state = ForwardState::Failed;
            f.view.problem = Some(why.clone());
            emit(inner);
            return Ok(Err(why));
        }
        (None, Ok(opened)) => return Err(Stale(opened)),
        (None, Err(why)) => return Ok(Err(why)),
    };
    let local_port = opened.port();
    let url = local_url(local_port);
    f.view.local_port = Some(local_port);
    f.view.state = ForwardState::On;
    f.view.problem = (local_port != remote_port).then(|| format!("port {remote_port} is in use here, so the forward is on port {local_port}"));
    f.view.url = Some(url.clone());
    f.view.via = Some(match opened {
        Opened::Line(_) => ForwardVia::Line,
        Opened::Ssh { .. } => ForwardVia::Ssh,
    });
    if let Opened::Ssh { child, .. } = opened {
        let (stop, stopped) = oneshot::channel();
        f.own = Some(OwnSsh { stop, pid: child.id() });
        daemon.rt.spawn(watch_own(daemon.clone(), machine.to_string(), remote_port, plan.epoch, child, stopped));
    }
    save(inner);
    emit(inner);
    Ok(Ok(PortForwarded { url, local_port }))
}

/// Opens one forward and records the outcome. Holds the gate.
fn start(daemon: Arc<Daemon>, machine: &str, remote_port: u16) -> Pin<Box<dyn Future<Output = Result<PortForwarded, String>> + Send + '_>> {
    Box::pin(async move {
        let gate = daemon.lock().ports.gate.clone();
        let _one = gate.lock().await;
        let plan = {
            let mut inner = daemon.lock();
            if let Some(on) = find(&mut inner.ports, machine, remote_port).and_then(|f| f.view.url.clone().zip(f.view.local_port)) {
                return Ok(PortForwarded { url: on.0, local_port: on.1 });
            }
            plan(&daemon, &mut inner, machine, remote_port)?
        };
        let opened = open(&plan).await;
        let recorded = record(&daemon, &mut daemon.lock(), machine, &plan, opened);
        match recorded {
            Ok(outcome) => outcome,
            Err(Stale(opened)) => {
                close(&plan.target, plan.control.as_deref(), remote_port, opened).await;
                Err("the forward was stopped".into())
            }
        }
    })
}

/// `port_forward`. A space of this Mac needs no forward.
pub async fn forward(daemon: &Arc<Daemon>, worktree_id: Id, port: u16) -> Result<Value, RpcError> {
    let Some(machine) = machine_of(&worktree_id).map(str::to_string) else {
        return ok(PortForwarded { url: local_url(port), local_port: port });
    };
    {
        let mut inner = daemon.lock();
        let r = inner.remotes.get(&machine).ok_or_else(|| err(ErrorCode::NotFound, format!("no machine named {machine}")))?;
        if !r.mirror.worktrees.iter().any(|w| w.id == worktree_id) {
            return Err(err(ErrorCode::NotFound, format!("no space {worktree_id}")));
        }
        if r.machine.state != MachineState::Connected {
            return Err(err(ErrorCode::Io, format!("{machine} is not connected")));
        }
        if let Some(f) = find(&mut inner.ports, &machine, port) {
            f.view.worktree_id = worktree_id.clone();
        } else {
            let kept = Kept { machine: machine.clone(), worktree_id, remote_port: port, local_port: None };
            inner.ports.forwards.push(waiting(kept));
            save(&inner);
        }
    }
    start(daemon.clone(), &machine, port).await.map_err(|why| err(ErrorCode::Io, why)).and_then(ok)
}

/// What a stop must undo: the shared forward, or the own ssh.
struct Undo {
    target: String,
    control: Option<PathBuf>,
    shared: Vec<String>,
    own: Vec<OwnSsh>,
}

impl Undo {
    async fn run(self) {
        for own in self.own {
            let _ = own.stop.send(());
        }
        if let Some(control) = &self.control {
            for spec in &self.shared {
                let _ = run_control(control, "cancel", spec, &self.target).await;
            }
        }
    }
}

/// Takes the forwards that `pick` names out of the list. Under the lock.
fn take(daemon: &Daemon, inner: &mut Inner, machine: &str, pick: impl Fn(&Forward) -> bool) -> Option<Undo> {
    let target = inner.remotes.get(machine).map(|r| r.row.target.clone())?;
    let (gone, kept): (Vec<Forward>, Vec<Forward>) = std::mem::take(&mut inner.ports.forwards).into_iter().partition(|f| f.view.machine == machine && pick(f));
    inner.ports.forwards = kept;
    let control = ssh_control_path(&daemon.paths.data_dir, &target).filter(|p| p.exists());
    let shared = gone
        .iter()
        .filter(|f| f.view.via == Some(ForwardVia::Line) && f.view.state == ForwardState::On)
        .filter_map(|f| f.view.local_port.map(|p| spec(p, f.view.remote_port)))
        .collect();
    let own = gone.into_iter().filter_map(|f| f.own).collect();
    Some(Undo { target, control, shared, own })
}

/// `port_unforward`.
pub async fn unforward(daemon: &Arc<Daemon>, worktree_id: Id, port: u16) -> Result<Value, RpcError> {
    let Some(machine) = machine_of(&worktree_id).map(str::to_string) else { return Ok(Value::Null) };
    let gate = daemon.lock().ports.gate.clone();
    let _one = gate.lock().await;
    let undo = {
        let mut inner = daemon.lock();
        if !inner.ports.forwards.iter().any(|f| f.view.machine == machine && f.view.remote_port == port) {
            return Err(err(ErrorCode::NotFound, format!("no forward of port {port} on {machine}")));
        }
        let undo = take(daemon, &mut inner, &machine, |f| f.view.remote_port == port);
        save(&inner);
        emit(&mut inner);
        undo
    };
    if let Some(undo) = undo {
        undo.run().await;
    }
    Ok(Value::Null)
}

/// The machine is gone: its forwards end and the store forgets them. Under the lock, before the machine leaves
/// `remotes`.
pub fn machine_removed(daemon: &Daemon, inner: &mut Inner, machine: &str) {
    let Some(undo) = take(daemon, inner, machine, |_| true) else { return };
    save(inner);
    emit(inner);
    daemon.rt.spawn(undo.run());
}

/// The line is down: each forward of the machine waits, and its own ssh ends. A shared master can outlive its line
/// for `ControlPersist`, so the shared forward gets a cancel: else it holds the port, and the start after the redial
/// cannot tell that port from a port of another program. Under the lock.
pub fn line_down(daemon: &Daemon, inner: &mut Inner, machine: &str) {
    let target = inner.remotes.get(machine).map(|r| r.row.target.clone()).unwrap_or_default();
    let control = ssh_control_path(&daemon.paths.data_dir, &target).filter(|p| p.exists());
    let on_line = |f: &&mut Forward| f.view.state == ForwardState::On && f.view.via == Some(ForwardVia::Line);
    let mut changed = false;
    let mut shared = Vec::new();
    for f in inner.ports.forwards.iter_mut().filter(|f| f.view.machine == machine && f.view.state != ForwardState::Waiting) {
        if let (true, Some(port)) = (on_line(&f), f.view.local_port) {
            shared.push(spec(port, f.view.remote_port));
        }
        inner.ports.next_epoch += 1;
        f.epoch = inner.ports.next_epoch;
        if let Some(own) = f.own.take() {
            let _ = own.stop.send(());
        }
        f.view.state = ForwardState::Waiting;
        f.view.problem = Some("waits for the line".into());
        f.view.url = None;
        changed = true;
    }
    if changed {
        emit(inner);
    }
    if !shared.is_empty() {
        let gate = inner.ports.gate.clone();
        let undo = Undo { target, control, shared, own: vec![] };
        daemon.rt.spawn(async move {
            let _one = gate.lock().await;
            undo.run().await;
        });
    }
}

/// The line is up: the forwards of the machine start again, each on its last local port when it can.
pub fn line_up(daemon: &Arc<Daemon>, inner: &Inner, machine: &str) {
    let ports: Vec<u16> =
        inner.ports.forwards.iter().filter(|f| f.view.machine == machine && f.view.state != ForwardState::On).map(|f| f.view.remote_port).collect();
    if ports.is_empty() {
        return;
    }
    let (daemon, machine) = (daemon.clone(), machine.to_string());
    daemon.rt.clone().spawn(async move {
        for port in ports {
            if let Err(why) = start(daemon.clone(), &machine, port).await {
                tracing::info!("forward of port {port} on {machine}: {why}");
            }
        }
    });
}

/// At the stop of the daemon: no forward outlives it. The store keeps them for the next start.
pub async fn stop_all(daemon: &Daemon) {
    let undos: Vec<Undo> = {
        let mut inner = daemon.lock();
        let machines: Vec<String> = inner.remotes.keys().cloned().collect();
        machines.iter().filter_map(|m| take(daemon, &mut inner, m, |_| true)).collect()
    };
    for undo in undos {
        for own in &undo.own {
            if let Some(pid) = own.pid {
                unsafe { libc::kill(pid as i32, libc::SIGTERM) };
            }
        }
        let _ = tokio::time::timeout(Duration::from_secs(2), undo.run()).await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_forward_takes_the_same_port_when_it_is_free_and_else_the_next_free_one() {
        assert_eq!(choose_port(5173, &[], |_| true), Some(5173));
        assert_eq!(choose_port(5173, &[], |p| p != 5173), Some(5174));
        assert_eq!(choose_port(5173, &[5174], |p| p != 5173), Some(5175), "a port of another forward is taken");
        assert_eq!(choose_port(5173, &[], |_| false), None);
        assert_eq!(choose_port(65535, &[], |p| p != 65535), None, "no port above 65535");
    }

    #[test]
    fn the_shared_line_gets_a_forward_and_a_cancel_without_a_new_login() {
        let control = Path::new("/d/ssh/abc");
        assert_eq!(
            control_args(control, "forward", &spec(5174, 5173), "me@studio"),
            ["-S", "/d/ssh/abc", "-o", "BatchMode=yes", "-O", "forward", "-L", "5174:localhost:5173", "me@studio"]
        );
        assert_eq!(control_args(control, "cancel", &spec(5173, 5173), "me@studio")[5], "cancel");
    }

    #[test]
    fn an_own_ssh_has_the_options_of_the_line_and_ends_when_the_port_is_taken() {
        let args = own_args(&spec(8000, 8000), "me@studio");
        assert!(args.windows(2).any(|w| w == ["-o", "BatchMode=yes"]));
        assert!(args.windows(2).any(|w| w == ["-o", "ServerAliveInterval=15"]));
        assert!(args.windows(2).any(|w| w == ["-o", "ExitOnForwardFailure=yes"]));
        assert!(args.contains(&"-N".to_string()));
        assert_eq!(args[args.len() - 3..], ["-L", "8000:localhost:8000", "me@studio"]);
    }

    #[test]
    fn a_port_that_a_server_holds_here_is_not_free() {
        let held = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = held.local_addr().unwrap().port();
        assert!(!is_free(port));
        drop(held);
        assert!(is_free(port));
        assert_eq!(local_url(5173), "http://localhost:5173");
    }

    #[test]
    fn the_store_keeps_a_forward_without_its_state() {
        let kept = Kept { machine: "studio".into(), worktree_id: "studio/w1".into(), remote_port: 5173, local_port: Some(5174) };
        let back: Vec<Kept> = serde_json::from_str(&serde_json::to_string(&[kept.clone()]).unwrap()).unwrap();
        assert_eq!(back, [kept.clone()]);
        let f = waiting(kept);
        assert_eq!((f.view.state, f.view.local_port, f.view.url), (ForwardState::Waiting, Some(5174), None));
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_local_space_gets_its_own_address_and_a_dropped_line_makes_a_forward_wait() {
        let dir = PathBuf::from(format!("/tmp/tomo-ports-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("data")).unwrap();
        let daemon = Daemon::new(crate::config::Paths::new(dir.join("data")), crate::daemon::tests::no_seams(), Box::new(())).unwrap();
        assert_eq!(forward(&daemon, "w1".into(), 3000).await.unwrap(), serde_json::json!({ "url": "http://localhost:3000", "local_port": 3000 }));
        assert_eq!(forward(&daemon, "studio/w1".into(), 3000).await.unwrap_err().code, ErrorCode::NotFound, "no machine named studio");
        {
            let mut inner = daemon.lock();
            let mut f = waiting(Kept { machine: "studio".into(), worktree_id: "studio/w1".into(), remote_port: 5173, local_port: Some(5174) });
            f.view.state = ForwardState::On;
            f.view.via = Some(ForwardVia::Ssh);
            f.view.url = Some(local_url(5174));
            let (stop, mut stopped) = oneshot::channel();
            f.own = Some(OwnSsh { stop, pid: None });
            inner.ports.forwards.push(f);
            line_down(&daemon, &mut inner, "studio");
            let view = &inner.ports.forwards[0].view;
            assert_eq!((view.state, view.url.clone(), view.local_port), (ForwardState::Waiting, None, Some(5174)), "the forward keeps its port for the redial");
            assert!(stopped.try_recv().is_ok(), "the own ssh ends with the line");
        }
        daemon.shutdown();
        let _ = std::fs::remove_dir_all(&dir);
    }
}
