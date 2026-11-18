//! GitHub wire types. `lib.rs` re-exports them, so the generated TypeScript names stay the same.

use crate::{ActivityKinds, Id};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct PullRequest {
    pub number: u64,
    pub title: String,
    pub url: String,
    pub state: String,
    pub draft: bool,
    pub review_decision: Option<String>,
    pub mergeable: Option<String>,
    pub checks_passed: u32,
    pub checks_failed: u32,
    pub checks_pending: u32,
    pub fetched_at_ms: u64,
    #[serde(default)]
    pub head: String,
    /// The ticket keys that the head and the title name, in order, each once, such as `ENG-31`.
    #[serde(default)]
    pub tickets: Vec<String>,
    /// When GitHub last changed the pull request. 0 when `gh` gave no time.
    #[serde(default)]
    pub updated_at_ms: u64,
    /// The last checkout of `head` or commit on it in this worktree. 0 when the worktree has no entry for it.
    #[serde(default)]
    pub touched_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct PrStatusResult {
    pub available: bool,
    pub reason: Option<String>,
    /// The pull request of the branch that the worktree has now.
    pub pr: Option<PullRequest>,
    #[serde(default)]
    pub prs: Vec<PullRequest>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
pub enum GitHubActivity {
    #[serde(rename = "pr_merged")]
    PrMerged,
}

impl ActivityKinds for GitHubActivity {}

/// Why a pull request is in the review list, the most urgent first. `Ord` sorts the list in this order.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum ReviewWhy {
    /// The author asked you by name.
    Requested,
    /// The author pushed after your last review, and that review did not approve.
    NewCommits,
    /// The author asked a team that you are in.
    TeamRequested,
    Approved,
    /// You reviewed it, and someone else acts next.
    Reviewed,
    /// It does not involve you.
    Other,
    /// You wrote it, and it is open.
    Mine,
    /// You wrote it, and it merged in the last days.
    Merged,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum ReviewDecision {
    Approved,
    ChangesRequested,
    ReviewRequired,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum CheckState {
    Success,
    Failure,
    Pending,
    Error,
    Expected,
}

/// A pull request of a repository in Tomo: an open one, or one of yours that merged a short time ago.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct ReviewPr {
    pub repo_id: Id,
    pub number: u64,
    pub title: String,
    pub url: String,
    pub author: String,
    pub draft: bool,
    pub why: ReviewWhy,
    pub cross_repo: bool,
    /// The local branch of its review worktree: the head branch, or `review/<number>` for a pull request from a fork.
    pub branch: String,
    pub head_oid: String,
    pub review_decision: Option<ReviewDecision>,
    /// The checks of the last commit.
    pub checks: Option<CheckState>,
    pub additions: u64,
    pub deletions: u64,
    /// The newest push, or comment or review of a person who is not a bot.
    pub activity_ms: u64,
    /// The ticket keys that the head and the title name, such as `ENG-31`.
    pub tickets: Vec<String>,
    /// The approvals of people, one for each person whose latest review approves.
    pub approvals: u64,
    /// The comments on the conversation, bots included.
    pub comments: u64,
    /// GitHub cannot merge it into its base without a conflict.
    pub conflicts: bool,
    pub created_ms: u64,
    pub merged_ms: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct ReviewList {
    pub available: bool,
    pub reason: Option<String>,
    /// The most urgent first. In each `why`, a draft comes after the others, then the newest activity comes first.
    pub prs: Vec<ReviewPr>,
    pub fetched_at_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct ReviewOpened {
    pub worktree_id: Id,
    pub created: bool,
}
