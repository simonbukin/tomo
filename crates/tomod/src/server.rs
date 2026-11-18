use crate::daemon::{Client, Daemon};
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
            Call::RepoAdd { .. }
                | Call::RepoRemove { .. }
                | Call::RepoClone { .. }
                | Call::WorktreeRefresh
                | Call::WorktreeCreate(_)
                | Call::WorktreeArchive { .. }
                | Call::WorktreeRestore { .. }
                | Call::GitSummary { .. }
                | Call::BranchList { .. }
                | Call::FsRecent { .. }
                | Call::SystemStats
        )
}

async fn handle_conn(daemon: Arc<Daemon>, id: u64, stream: UnixStream) {
    let (rd, mut wr) = stream.into_split();
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<String>();
    daemon.lock().clients.insert(id, Client::new(tx.clone()));
    let writer = tokio::spawn(async move {
        while let Some(line) = rx.recv().await {
            if wr.write_all(line.as_bytes()).await.is_err() || wr.write_all(b"\n").await.is_err() {
                break;
            }
        }
    });
    let mut lines = BufReader::with_capacity(256 * 1024, rd).lines();
    loop {
        let peer = daemon.lock().clients.get(&id).is_some_and(|c| c.source == crate::machines::PEER);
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
                let _ = tx.send(serde_json::to_string(&frame).unwrap_or_default());
                continue;
            }
        };
        let remote = crate::machines::route(&daemon.lock(), id, &req.call);
        if let Some(remote) = remote {
            let sent = remote.and_then(|(machine, call)| crate::machines::send(&daemon, id, &machine, call));
            let tracked = crate::daemon::tracked_call(&req.call);
            let (tx, d) = (tx.clone(), daemon.clone());
            tokio::spawn(async move {
                let answer = crate::machines::answer(sent).await;
                if let Some(name) = tracked.filter(|_| answer.is_ok()) {
                    d.record_call(id, name);
                }
                let frame = to_frame(req.id, answer);
                let _ = tx.send(serde_json::to_string(&frame).unwrap_or_default());
            });
            continue;
        }
        if is_slow(&req.call) {
            let d = daemon.clone();
            let tx = tx.clone();
            tokio::spawn(async move {
                let frame = to_frame(req.id, crate::dispatch::handle(&d, id, req.call).await);
                let _ = tx.send(serde_json::to_string(&frame).unwrap_or_default());
            });
        } else {
            let frame = to_frame(req.id, crate::dispatch::handle(&daemon, id, req.call).await);
            let _ = tx.send(serde_json::to_string(&frame).unwrap_or_default());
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

fn to_frame(id: u64, result: Result<serde_json::Value, RpcError>) -> Frame {
    match result {
        Ok(result) => Frame::Response { id, result },
        Err(error) => Frame::Error { id, error },
    }
}
