//! Composition root: sends each addon `Call` to its addon, and every other `Call` to Core.

use crate::addons::{actions, github, linear, runtime, towns, usage};
use crate::daemon::{ok, Daemon, Inner};
use serde_json::Value;
use std::sync::Arc;
use tomo_proto::{ActivityEvent, Call, RpcError, Snapshot, TownPr};

/// Addon calls that wait on a subprocess. `server.rs` runs them in their own task, as it does for slow Core calls.
pub fn is_slow(call: &Call) -> bool {
    matches!(call, Call::PrStatus { .. } | Call::RuntimeList { .. } | Call::ReviewList { .. } | Call::ReviewOpen { .. } | Call::LinearGet { .. } | Call::LinearLogin { .. } | Call::LinearLogout)
}

pub async fn handle(daemon: &Arc<Daemon>, client_id: u64, call: Call) -> Result<Value, RpcError> {
    let tracked = crate::daemon::tracked_call(&call);
    let result = route(daemon, client_id, call).await;
    if let Some(name) = tracked.filter(|_| result.is_ok()) {
        daemon.record_call(client_id, name);
    }
    result
}

async fn route(daemon: &Arc<Daemon>, client_id: u64, call: Call) -> Result<Value, RpcError> {
    match call {
        Call::Subscribe => {
            let core = daemon.subscribe(client_id)?;
            let inner = daemon.lock();
            let snapshot = Snapshot { core, usage: usage::snapshots(&inner), actions: actions::snapshot(&inner), endpoints: runtime::snapshot(&inner), linear: linear::snapshot(&inner) };
            drop(inner);
            ok(snapshot)
        }
        Call::RuntimeList { worktree_id } => runtime::list(daemon, worktree_id).await,
        Call::ActionList { worktree_id } => actions::list(daemon, worktree_id),
        Call::ActionRun { worktree_id, action_id } => actions::run(daemon, &worktree_id, &action_id),
        Call::ActionStop { worktree_id, action_id } => actions::stop(daemon, &worktree_id, &action_id),
        Call::ActionRestart { worktree_id, action_id } => actions::restart(daemon, &worktree_id, &action_id),
        Call::TownList => towns::list(daemon),
        Call::TownPick => towns::pick(daemon),
        Call::TownHistory { slug } => towns::history(daemon, &slug, town_pr),
        Call::PrStatus { worktree_id } => github::pr_status(daemon, worktree_id).await,
        Call::UsageGet { refresh } => usage::get(daemon, refresh).await,
        Call::LinearGet { refresh } => linear::get(daemon, refresh).await,
        Call::LinearLogin { key } => linear::login(daemon, key).await,
        Call::LinearLogout => linear::logout(daemon).await,
        Call::ReviewList { refresh } => github::reviews::list(daemon, refresh).await,
        Call::ReviewOpen { repo_id, number } => github::reviews::open(daemon, repo_id, number).await,
        call => daemon.handle(client_id, call).await,
    }
}

/// The pull request in a town history comes from GitHub. Without the GitHub addon, Towns gets `|_, _, _| None`.
fn town_pr(inner: &Inner, worktree_id: &str, events: &[ActivityEvent]) -> Option<TownPr> {
    github::known_pr(inner, worktree_id, events).map(|pr| TownPr { number: pr.number, url: pr.url, state: pr.state })
}
