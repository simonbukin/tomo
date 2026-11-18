//! Import: the agent sessions that this machine keeps and that no pane runs, and the space that resumes one.
//! See docs/machines.md, "Import sessions".

use crate::daemon::{err, ok, Daemon, Inner};
use crate::providers::{self, Found};
use serde_json::Value;
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tomo_proto::{ErrorCode, Id, RpcError, ScannedSession};

pub const DEFAULT_LIMIT: usize = 200;
pub const MAX_LIMIT: usize = 1000;

/// A space as an import sees it.
#[derive(Debug, Clone, PartialEq)]
pub struct Space {
    pub id: Id,
    pub path: PathBuf,
    pub loose: bool,
}

/// The spaces that an import can use: not archived, and on disk.
pub fn spaces(inner: &Inner) -> Vec<Space> {
    inner
        .worktrees
        .values()
        .filter(|w| w.archived_at_ms.is_none() && w.exists)
        .map(|w| Space { id: w.id.clone(), path: w.path.clone(), loose: crate::spaces::is_loose(&w.repo_id) })
        .collect()
}

/// The space for `folder`: the deepest worktree that holds it, else a loose space at it. A loose space at a parent
/// folder does not count, because a loose space at the home folder would then hold every session.
pub fn covering(spaces: &[Space], folder: &Path) -> Option<Id> {
    let checkout = spaces.iter().filter(|s| !s.loose && folder.starts_with(&s.path)).max_by_key(|s| s.path.as_os_str().len());
    let loose = || spaces.iter().filter(|s| s.loose && s.path == folder).min_by_key(|s| s.id.clone());
    checkout.or_else(loose).map(|s| s.id.clone())
}

/// The session of each agent in a pane. Pi can name its session by the path of its file.
pub fn live_sessions(inner: &Inner) -> HashSet<String> {
    inner.agents.values().filter_map(|a| a.session_ref.clone()).collect()
}

pub fn is_live(live: &HashSet<String>, found: &Found) -> bool {
    live.contains(&found.session.id) || live.contains(found.session.path.to_string_lossy().as_ref())
}

/// `refs` are the names of one session, from `providers::session_refs`.
pub fn runs(live: &HashSet<String>, refs: &[String]) -> bool {
    refs.iter().any(|r| live.contains(r))
}

/// `real` is the folder with its links resolved, or `None` when the folder is gone.
pub fn scanned(found: Found, real: Option<&Path>, spaces: &[Space]) -> ScannedSession {
    ScannedSession {
        kind: found.session.kind,
        session_id: found.session.id,
        folder_exists: real.is_some(),
        worktree_id: real.and_then(|r| covering(spaces, r)),
        folder: found.folder,
        title: found.session.title,
        branch: found.session.branch,
        updated_at_ms: found.session.updated_at_ms,
        turns: found.session.turns,
    }
}

/// A session id goes to the agent as an argument, so it must not look like a flag.
pub fn check_session_id(session_id: &str) -> Result<(), RpcError> {
    match session_id.trim() {
        "" => Err(err(ErrorCode::BadRequest, "give a session id")),
        s if s.starts_with('-') => Err(err(ErrorCode::BadRequest, format!("{s} is not a session id"))),
        _ => Ok(()),
    }
}

pub async fn scan(daemon: &Arc<Daemon>, limit: Option<usize>, since_ms: Option<u64>) -> Result<Value, RpcError> {
    let limit = limit.unwrap_or(DEFAULT_LIMIT).min(MAX_LIMIT);
    let (spaces, live) = {
        let inner = daemon.lock();
        (spaces(&inner), live_sessions(&inner))
    };
    let home = dirs::home_dir().ok_or_else(|| err(ErrorCode::Internal, "no home folder"))?;
    let d = daemon.clone();
    let list = tokio::task::spawn_blocking(move || {
        let mut cache = d.session_scan.lock().unwrap_or_else(|p| p.into_inner());
        providers::scan(&home, since_ms.unwrap_or(0), limit, &|f| is_live(&live, f), &mut cache)
            .into_iter()
            .map(|f| {
                let real = std::fs::canonicalize(&f.folder).ok().filter(|r| r.is_dir());
                scanned(f, real.as_deref(), &spaces)
            })
            .collect::<Vec<_>>()
    })
    .await
    .map_err(|e| err(ErrorCode::Internal, e.to_string()))?;
    ok(list)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn space(id: &str, path: &str, loose: bool) -> Space {
        Space { id: id.into(), path: PathBuf::from(path), loose }
    }

    #[test]
    fn the_deepest_worktree_holds_a_folder_and_a_loose_space_only_its_own() {
        let spaces = [space("home", "/u", true), space("repo", "/u/repo", false), space("wt", "/u/repo/wt", false), space("side", "/u/side", true)];
        assert_eq!(covering(&spaces, Path::new("/u/repo/wt/src")).as_deref(), Some("wt"));
        assert_eq!(covering(&spaces, Path::new("/u/repo")).as_deref(), Some("repo"));
        assert_eq!(covering(&spaces, Path::new("/u/side")).as_deref(), Some("side"));
        assert_eq!(covering(&spaces, Path::new("/u/side/deeper")), None, "a loose space holds only its own folder");
        assert_eq!(covering(&spaces, Path::new("/u")).as_deref(), Some("home"));
        assert_eq!(covering(&spaces, Path::new("/u/repository")), None, "a path prefix is not a parent folder");
    }

    #[test]
    fn a_pane_runs_a_session_by_its_id_or_by_the_path_of_its_file() {
        let refs = ["p1".to_string(), "/h/.pi/agent/sessions/--w--/t_p1.jsonl".to_string()];
        let live = |r: &str| HashSet::from([r.to_string()]);
        assert!(runs(&live("p1"), &refs));
        assert!(runs(&live("/h/.pi/agent/sessions/--w--/t_p1.jsonl"), &refs), "a pi pane holds its session by the file");
        assert!(!runs(&live("p2"), &refs));
    }

    #[test]
    fn a_session_id_cannot_be_a_flag() {
        assert!(check_session_id("3b61d147-77c7-4d71-9108-80a0ee8d8b42").is_ok());
        assert!(check_session_id("ses_0123").is_ok());
        assert!(check_session_id("--dangerously-skip-permissions").is_err());
        assert!(check_session_id(" ").is_err());
    }
}
