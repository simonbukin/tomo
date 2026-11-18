//! Composition root: sends each addon `Call` to its addon, and every other `Call` to Core.

use crate::addons::{actions, github, runtime};
use crate::daemon::{ok, Daemon};
use crate::machines;
use serde_json::Value;
use std::sync::Arc;
use tomo_proto::{Call, RpcError, Snapshot};

/// Addon calls that wait on a subprocess. `server.rs` runs them in their own task, as it does for slow Core calls.
pub fn is_slow(call: &Call) -> bool {
    matches!(call, Call::PrStatus { .. } | Call::RuntimeList { .. } | Call::ReviewList { .. } | Call::ReviewOpen { .. })
}

pub async fn handle(daemon: &Arc<Daemon>, client_id: u64, call: Call) -> Result<Value, RpcError> {
    let view = machines::route_view(&daemon.lock(), client_id);
    match machines::send_routed(daemon, client_id, machines::route(&view, &call)) {
        Some(sent) => {
            let tracked = crate::daemon::tracked_call(&call);
            let result = machines::answer(sent).await;
            if let Some(name) = tracked.filter(|_| result.is_ok()) {
                daemon.record_call(client_id, name);
            }
            result
        }
        None => handle_here(daemon, client_id, call).await,
    }
}

/// A call that `machines::route` kept on this machine. `server.rs` routes first and then calls this.
pub async fn handle_here(daemon: &Arc<Daemon>, client_id: u64, call: Call) -> Result<Value, RpcError> {
    let tracked = crate::daemon::tracked_call(&call);
    let result = route_here(daemon, client_id, call).await;
    if let Some(name) = tracked.filter(|_| result.is_ok()) {
        daemon.record_call(client_id, name);
    }
    result
}

async fn route_here(daemon: &Arc<Daemon>, client_id: u64, call: Call) -> Result<Value, RpcError> {
    match call {
        Call::Subscribe => {
            let core = daemon.subscribe(client_id)?;
            let snapshot = {
                let inner = daemon.lock();
                let snapshot = Snapshot { core, actions: actions::snapshot(&inner), endpoints: runtime::snapshot(&inner) };
                match is_peer(&inner, client_id) {
                    true => snapshot,
                    false => {
                        let mut merged = machines::merge_snapshot(&inner, snapshot);
                        machines::mirrored_addons(&inner).into_iter().for_each(|addons| crate::addons::merge_mirrored(&mut merged, addons));
                        merged
                    }
                }
            };
            ok(snapshot)
        }
        Call::AttentionClear => {
            let cleared = daemon.handle(client_id, Call::AttentionClear).await?;
            let mut inner = daemon.lock();
            if !is_peer(&inner, client_id) {
                machines::broadcast(&mut inner, "attention_clear");
                machines::resend_unreached_attention(&mut inner);
            }
            Ok(cleared)
        }
        call @ Call::Search { .. } => {
            daemon.handle(client_id, call.clone()).await?;
            let mut inner = daemon.lock();
            let machines = match is_peer(&inner, client_id) {
                true => vec![],
                false => machines::search_everywhere(&mut inner, client_id, &call),
            };
            ok(serde_json::json!({ "machines": machines }))
        }
        Call::MachineList => ok(machines::views(&daemon.lock())),
        Call::OpenOnMachine { machine, path, line } => machines::open_on_machine(daemon, &machine, &path, line),
        Call::MachineAdd { name, target } => machines::add(daemon, name, target),
        Call::MachineRemove { name } => machines::remove(daemon, &name),
        Call::MachineDial { name } => machines::dial(daemon, &name),
        Call::PortForward { worktree_id, port } => crate::ports::forward(daemon, worktree_id, port).await,
        Call::PortUnforward { worktree_id, port } => crate::ports::unforward(daemon, worktree_id, port).await,
        Call::PortList => ok(crate::ports::views(&daemon.lock())),
        call @ (Call::RepoList | Call::WorktreeList | Call::AgentList { worktree_id: None } | Call::PaneList { worktree_id: None }) => {
            let local = daemon.handle(client_id, call.clone()).await?;
            let inner = daemon.lock();
            match is_peer(&inner, client_id) {
                true => Ok(local),
                false => Ok(machines::merge_list(&inner, &call, local)),
            }
        }
        Call::RuntimeList { worktree_id } => runtime::list(daemon, worktree_id).await,
        Call::ActionList { worktree_id } => actions::list(daemon, worktree_id),
        Call::ActionRun { worktree_id, action_id } => actions::run(daemon, &worktree_id, &action_id),
        Call::ActionStop { worktree_id, action_id } => actions::stop(daemon, &worktree_id, &action_id),
        Call::ActionRestart { worktree_id, action_id } => actions::restart(daemon, &worktree_id, &action_id),
        Call::PrStatus { worktree_id } => github::pr_status(daemon, worktree_id).await,
        Call::ReviewList { refresh } => github::reviews::list(daemon, refresh).await,
        Call::ReviewOpen { repo_id, number } => github::reviews::open(daemon, repo_id, number).await,
        call => daemon.handle(client_id, call).await,
    }
}

fn is_peer(inner: &crate::daemon::Inner, client_id: u64) -> bool {
    inner.clients.get(&client_id).is_some_and(|c| c.is_peer())
}
