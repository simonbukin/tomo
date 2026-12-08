use crate::daemon::{Client, Daemon, Out};
use crate::wire::{PaneBytes, Packer};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::net::{UnixListener, UnixStream};
use tomo_proto::*;

static NEXT_CLIENT: AtomicU64 = AtomicU64::new(1);
/// A peer sends a heartbeat every 15 s (`machines.rs`). A peer that sends nothing for this long lost its line, and
/// sshd can take hours to see that. Its events would fill a queue with no limit until then.
const PEER_SILENCE: std::time::Duration = std::time::Duration::from_secs(60);

pub async fn serve(daemon: Arc<Daemon>, listener: UnixListener) {
    loop {
        match listener.accept().await {
            Ok((stream, _)) => {
                let id = NEXT_CLIENT.fetch_add(1, Ordering::Relaxed);
                tokio::spawn(handle_conn(daemon.clone(), id, stream));
            }
            Err(e) => {
                tracing::warn!("accept: {e}");
                tokio::time::sleep(std::time::Duration::from_millis(100)).await;
            }
        }
    }
}

/// A call that waits on the network runs in its own task, so it does not hold up the other calls of its client.
fn is_slow(call: &Call) -> bool {
    matches!(call, Call::WorktreeCreate(_) | Call::RepoSync { .. }) || crate::dispatch::is_slow(call)
        || matches!(
            call,
            Call::SessionScan { .. }
                | Call::MessageSend { .. }
                | Call::PortForward { .. }
                | Call::PortUnforward { .. }
                | Call::RepoAdd { .. }
                | Call::RepoRemove { .. }
                | Call::RepoClone { .. }
                | Call::WorktreeRefresh
                | Call::WorktreeCreate(_)
                | Call::WorktreeArchive { .. }
                | Call::WorktreeRestore { .. }
                | Call::GitSummary { .. }
                | Call::GitChanges { .. }
                | Call::GitDiff { .. }
                | Call::BranchList { .. }
                | Call::FsRecent { .. }
                | Call::SystemStats
        )
}

async fn handle_conn(daemon: Arc<Daemon>, id: u64, stream: UnixStream) {
    let (rd, mut wr) = stream.into_split();
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<Out>();
    daemon.lock().clients.insert(id, Client::new(tx.clone()));
    let writer = tokio::spawn(async move {
        let mut packer = None;
        let mut held = None;
        loop {
            let out = match held.take() {
                Some(out) => out,
                None => match rx.recv().await {
                    Some(out) => out,
                    None => break,
                },
            };
            let out = match out {
                Out::Pane(first) => {
                    let (run, next) = coalesce(first, std::iter::from_fn(|| rx.try_recv().ok()));
                    held = next;
                    Out::Pane(run)
                }
                other => other,
            };
            let Some(bytes) = wire_bytes(out, &mut packer) else { continue };
            if wr.write_all(&bytes).await.is_err() {
                break;
            }
        }
    });
    let mut lines = BufReader::with_capacity(256 * 1024, rd).lines();
    loop {
        let peer = daemon.lock().clients.get(&id).is_some_and(|c| c.is_peer());
        let next = match peer {
            true => match tokio::time::timeout(PEER_SILENCE, lines.next_line()).await {
                Ok(next) => next,
                Err(_) => {
                    tracing::info!("client {id}: a peer line went silent; dropping it");
                    break;
                }
            },
            false => lines.next_line().await,
        };
        let Ok(Some(line)) = next else { break };
        if line.trim().is_empty() {
            continue;
        }
        let req: Request = match serde_json::from_str(&line) {
            Ok(r) => r,
            Err(e) => {
                let id = serde_json::from_str::<serde_json::Value>(&line).ok().and_then(|v| v["id"].as_u64()).unwrap_or(0);
                let frame = Frame::Error { id, error: RpcError { code: ErrorCode::BadRequest, message: format!("bad request: {e}") } };
                let _ = tx.send(Out::Line(serde_json::to_string(&frame).unwrap_or_default()));
                continue;
            }
        };
        let view = crate::machines::route_view(&daemon.lock(), id);
        let route = crate::machines::route(&view, &req.call);
        if let Some(sent) = crate::machines::send_routed(&daemon, id, route) {
            let tracked = crate::daemon::tracked_call(&req.call);
            let (tx, d) = (tx.clone(), daemon.clone());
            tokio::spawn(async move {
                let answer = crate::machines::answer(sent).await;
                if let Some(name) = tracked.filter(|_| answer.is_ok()) {
                    d.record_call(id, name);
                }
                let frame = to_frame(req.id, answer);
                let _ = tx.send(Out::Line(serde_json::to_string(&frame).unwrap_or_default()));
            });
            continue;
        }
        if is_slow(&req.call) {
            let d = daemon.clone();
            let tx = tx.clone();
            tokio::spawn(async move {
                let frame = to_frame(req.id, crate::dispatch::handle_here(&d, id, req.call).await);
                let _ = tx.send(Out::Line(serde_json::to_string(&frame).unwrap_or_default()));
            });
        } else {
            let frame = to_frame(req.id, crate::dispatch::handle_here(&daemon, id, req.call).await);
            let _ = tx.send(Out::Line(serde_json::to_string(&frame).unwrap_or_default()));
        }
    }
    {
        let mut inner = daemon.lock();
        if let Some(gone) = inner.clients.remove(&id) {
            crate::machines::client_gone(&mut inner, &gone.attached);
        }
    }
    writer.abort();
}

/// A program that writes line by line makes many small chunks. On a line that falls behind, the output of one pane
/// that already waits in the queue goes as one frame: one header, and longer runs for zstd. Nothing waits for more
/// output. The first item that does not join comes back.
const COALESCE_MAX: usize = 256 * 1024;

fn coalesce(first: Arc<PaneBytes>, mut waiting: impl Iterator<Item = Out>) -> (Arc<PaneBytes>, Option<Out>) {
    let mut run = vec![first];
    let mut size = run[0].bytes.len();
    let stop = loop {
        match waiting.next() {
            Some(Out::Pane(p)) if p.pane_id == run[0].pane_id && size + p.bytes.len() <= COALESCE_MAX => {
                size += p.bytes.len();
                run.push(p);
            }
            other => break other,
        }
    };
    let joined = match run.as_slice() {
        [one] => one.clone(),
        [.., last] => Arc::new(PaneBytes { pane_id: last.pane_id.clone(), offset: last.offset, bytes: run.iter().flat_map(|p| p.bytes.iter().copied()).collect() }),
        [] => unreachable!("the run starts with the first output"),
    };
    (joined, stop)
}

/// The bytes of one item for the socket. Pane output that cannot go as a frame goes as JSON.
fn wire_bytes(out: Out, packer: &mut Option<Packer>) -> Option<Vec<u8>> {
    let line = match out {
        Out::Line(line) => line,
        Out::Packing(packing) => {
            *packer = Packer::new(packing).inspect_err(|e| tracing::warn!("binary pane frames: {e}")).ok();
            return None;
        }
        Out::Pane(p) => match packer.as_mut().map(|k| k.frame(&p)) {
            Some(Ok(Some(frame))) => return Some(frame),
            _ => crate::daemon::pane_output_json(&p.pane_id, &p.bytes, Some(p.offset)),
        },
    };
    Some([line.as_bytes(), b"\n"].concat())
}

fn to_frame(id: u64, result: Result<serde_json::Value, RpcError>) -> Frame {
    match result {
        Ok(result) => Frame::Response { id, result },
        Err(error) => Frame::Error { id, error },
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::wire::{Packing, RAW};

    fn output(pane_id: &str, offset: u64, bytes: &[u8]) -> Arc<PaneBytes> {
        Arc::new(PaneBytes { pane_id: pane_id.into(), offset, bytes: bytes.into() })
    }

    #[test]
    fn waiting_output_of_one_pane_joins_into_one_frame_with_the_last_offset() {
        let waiting = vec![Out::Pane(output("p", 4, b"cd")), Out::Pane(output("q", 9, b"x")), Out::Pane(output("p", 5, b"e"))];
        let (run, next) = coalesce(output("p", 2, b"ab"), waiting.into_iter());
        assert_eq!((&run.bytes[..], run.offset), (&b"abcd"[..], 4));
        assert!(matches!(next, Some(Out::Pane(p)) if p.pane_id == "q"), "another pane ends the run");
        let (run, next) = coalesce(output("p", 2, b"ab"), [Out::Line("{}".into())].into_iter());
        assert_eq!((&run.bytes[..], run.offset), (&b"ab"[..], 2));
        assert!(matches!(next, Some(Out::Line(_))), "a JSON line keeps its place after the output before it");
        let big = vec![0u8; COALESCE_MAX];
        let (run, next) = coalesce(output("p", 1, b"a"), [Out::Pane(output("p", 2, &big))].into_iter());
        assert_eq!(run.bytes.len(), 1, "a run stays under the limit");
        assert!(next.is_some());
    }

    #[test]
    fn pane_output_is_a_frame_after_the_packing_and_json_before_it() {
        let output = || Out::Pane(Arc::new(PaneBytes { pane_id: "p".into(), offset: 3, bytes: b"abc"[..].into() }));
        let mut packer = None;
        let json = wire_bytes(output(), &mut packer).unwrap();
        assert!(json.starts_with(b"{") && json.ends_with(b"\n"), "{}", String::from_utf8_lossy(&json));
        assert_eq!(wire_bytes(Out::Packing(Packing::Raw), &mut packer), None);
        assert_eq!(wire_bytes(output(), &mut packer).unwrap()[0], RAW);
        assert_eq!(wire_bytes(Out::Line("{}".into()), &mut packer).unwrap(), b"{}\n");
    }
}
