//! Reviews: the open pull requests in the GitHub repositories of Tomo, yours that merged a short time ago, and a worktree for one on request.

use super::{gh, model, review_model};
use crate::addons;
use crate::daemon::{err, ok, Daemon, Inner, WorktreeState};
use crate::git;
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;
use tomo_proto::*;

const POLL_TICK: Duration = Duration::from_secs(30);

pub async fn list(daemon: &Arc<Daemon>, refresh: bool) -> Result<Value, RpcError> {
    let cached = addons::state(&daemon.lock()).github.reviews.clone();
    match !refresh && review_model::fresh(cached.as_ref(), now_ms()) {
        true => ok(cached),
        false => ok(update(daemon).await),
    }
}

async fn ask(repo_id: Id, path: PathBuf, repo: String) -> Result<Vec<ReviewPr>, String> {
    let (owner, name) = repo.split_once('/').unwrap_or(("", ""));
    let fields = [
        format!("owner={owner}"),
        format!("name={name}"),
        format!("direct={}", review_model::search(&repo, "user-review-requested:@me")),
        format!("any={}", review_model::search(&repo, "review-requested:@me")),
        format!("merged={}", review_model::merged_search(&repo)),
        format!("query={}", review_model::QUERY),
    ];
    let args: Vec<&str> = ["api", "graphql"].into_iter().chain(fields.iter().flat_map(|f| ["-f", f.as_str()])).collect();
    review_model::data_of(gh(&path, &args).await).map(|data| review_model::parse(&repo_id, now_ms(), &data))
}

async fn update(daemon: &Arc<Daemon>) -> ReviewList {
    let repos: Vec<(Id, PathBuf, String)> =
        daemon.lock().repos.iter().filter(|r| r.exists).filter_map(|r| Some((r.id.clone(), r.path.clone(), r.remote_url.as_deref().and_then(model::remote_repo)?))).collect();
    let mut asks = tokio::task::JoinSet::new();
    for (id, path, repo) in repos {
        asks.spawn(ask(id, path, repo));
    }
    let list = review_model::answer(asks.join_all().await, now_ms());
    {
        let mut inner = daemon.lock();
        let before = addons::state_mut(&mut inner).github.reviews.replace(list.clone());
        if review_model::changed(before.as_ref(), &list) {
            Daemon::emit(&mut inner, Event::ReviewsChanged { reviews: list.clone() });
        }
    }
    list
}

fn review_worktree<'a>(inner: &'a Inner, pr: &ReviewPr) -> Option<&'a WorktreeState> {
    inner.worktrees.values().find(|w| w.exists && w.repo_id == pr.repo_id && w.branch.as_deref() == Some(pr.branch.as_str()))
}

async fn catch_up(repo: &Path, worktree: &Path, pr: &ReviewPr) -> bool {
    let refs = review_model::head_refs(pr);
    git::fetch_refspec(repo, &refs.refspec).await.is_ok() && matches!(git::tracked_dirty(worktree).await, Ok(false)) && git::fast_forward_to(worktree, &refs.tracking).await.is_ok()
}

async fn sync(daemon: &Arc<Daemon>, list: &ReviewList) {
    let behind: Vec<(Id, PathBuf, PathBuf, ReviewPr)> = {
        let inner = daemon.lock();
        list.prs
            .iter()
            .filter(|pr| review_model::follows_upstream(pr))
            .filter_map(|pr| {
                let w = review_worktree(&inner, pr).filter(|w| w.head != pr.head_oid)?;
                let repo = inner.repos.iter().find(|r| r.id == pr.repo_id)?;
                Some((w.id.clone(), w.path.clone(), repo.path.clone(), pr.clone()))
            })
            .collect()
    };
    for (id, path, repo, pr) in behind {
        if catch_up(&repo, &path, &pr).await {
            daemon.refresh_git(&id).await;
        }
    }
}

pub async fn open(daemon: &Arc<Daemon>, repo_id: Id, number: u64) -> Result<Value, RpcError> {
    let (pr, repo_path, existing) = {
        let inner = daemon.lock();
        let pr = addons::state(&inner)
            .github
            .reviews
            .iter()
            .flat_map(|l| l.prs.iter())
            .find(|p| p.repo_id == repo_id && p.number == number)
            .cloned()
            .ok_or_else(|| err(ErrorCode::NotFound, "the pull request is not in the review list"))?;
        if pr.why == ReviewWhy::Merged {
            return Err(err(ErrorCode::BadRequest, "the pull request is merged"));
        }
        let repo_path = inner.repos.iter().find(|r| r.id == repo_id).map(|r| r.path.clone()).ok_or_else(|| err(ErrorCode::NotFound, "repo not found"))?;
        let existing = review_worktree(&inner, &pr).map(|w| (w.id.clone(), w.path.clone()));
        (pr, repo_path, existing)
    };
    if let Some((worktree_id, path)) = existing {
        if review_model::follows_upstream(&pr) && catch_up(&repo_path, &path, &pr).await {
            daemon.refresh_git(&worktree_id).await;
        }
        return ok(ReviewOpened { worktree_id, created: false });
    }
    let refs = review_model::head_refs(&pr);
    git::fetch_refspec(&repo_path, &refs.refspec).await.map_err(|e| err(ErrorCode::Git, e.to_string()))?;
    let reuse = git::branch_exists(&repo_path, &pr.branch).await;
    let spec = WorktreeCreate { repo_id, branch: pr.branch.clone(), new_branch: !reuse, start_ref: (!reuse).then(|| refs.tracking.clone()), path: None, name_hint: None, metadata: None };
    let created: Worktree = serde_json::from_value(daemon.handle(0, Call::WorktreeCreate(spec)).await?).map_err(|e| err(ErrorCode::Internal, e.to_string()))?;
    if reuse {
        let _ = git::fast_forward_to(&created.path, &refs.tracking).await;
    }
    ok(ReviewOpened { worktree_id: created.id, created: true })
}

pub async fn run(daemon: Arc<Daemon>) {
    loop {
        tokio::time::sleep(POLL_TICK).await;
        let (subscribed, fetched_at_ms) = {
            let inner = daemon.lock();
            (inner.clients.values().any(|c| c.subscribed), addons::state(&inner).github.reviews.as_ref().map(|l| l.fetched_at_ms))
        };
        if review_model::due(subscribed, fetched_at_ms, now_ms()) {
            let list = update(&daemon).await;
            sync(&daemon, &list).await;
        }
    }
}
