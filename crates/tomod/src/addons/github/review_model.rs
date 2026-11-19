
use super::model::tickets;
use serde_json::Value;
use std::cmp::Reverse;
use std::collections::HashSet;
use std::process::Output;
use tomo_proto::{utc_ms, CheckState, ReviewDecision, ReviewList, ReviewPr, ReviewWhy};

// ponytail: one page of the 100 newest open pull requests of each repository and of the 30 of yours that merged last; page with `pageInfo` if a repository has more.
pub const QUERY: &str = include_str!("reviews.graphql");

pub const FRESH_MS: u64 = 60_000;

pub const POLL_MS: u64 = 5 * 60_000;

/// A pull request of yours that merged in this time stays in the list.
pub const MERGED_FOR_MS: u64 = 7 * 24 * 60 * 60_000;

pub fn search(repo: &str, qualifier: &str) -> String {
    format!("is:pr is:open repo:{repo} {qualifier}")
}

/// Your merged pull requests, the last updated first. A query for the repository would give those of all authors.
pub fn merged_search(repo: &str) -> String {
    format!("is:pr is:merged repo:{repo} author:@me sort:updated-desc")
}

fn nodes(v: &Value) -> impl Iterator<Item = &Value> {
    v["nodes"].as_array().into_iter().flatten()
}

fn time(v: &Value) -> u64 {
    v.as_str().and_then(utc_ms).unwrap_or(0)
}

fn is_person(author: &Value) -> bool {
    author.is_object() && author["__typename"] != "Bot"
}

/// A GitHub enum value such as `CHANGES_REQUESTED`. A value that Tomo does not know is None, not a failure.
fn enum_of<T: serde::de::DeserializeOwned>(v: &Value) -> Option<T> {
    v.as_str().and_then(|s| serde_json::from_value(Value::String(s.to_lowercase())).ok())
}

fn numbers(v: &Value) -> HashSet<u64> {
    nodes(v).filter_map(|n| n["number"].as_u64()).collect()
}

pub struct YourReview {
    pub approved: bool,
    pub at_ms: u64,
}

pub fn why(direct: bool, any: bool, yours: Option<YourReview>, pushed_ms: u64, decision: Option<ReviewDecision>) -> ReviewWhy {
    let pushed_since = yours.as_ref().is_some_and(|r| !r.approved && pushed_ms > r.at_ms);
    match () {
        _ if direct => ReviewWhy::Requested,
        _ if pushed_since => ReviewWhy::NewCommits,
        _ if any => ReviewWhy::TeamRequested,
        _ if decision == Some(ReviewDecision::Approved) => ReviewWhy::Approved,
        _ if yours.is_some() => ReviewWhy::Reviewed,
        _ => ReviewWhy::Other,
    }
}

fn review_pr(repo_id: &str, me: &str, direct: &HashSet<u64>, any: &HashSet<u64>, p: &Value, yours: Option<ReviewWhy>) -> Option<ReviewPr> {
    let number = p["number"].as_u64()?;
    let commit = &p["commits"]["nodes"][0]["commit"];
    let pushed_ms = time(&commit["committedDate"]);
    let reviews: Vec<&Value> = nodes(&p["latestReviews"]).filter(|r| is_person(&r["author"])).collect();
    let approvals = reviews.iter().filter(|r| r["state"] == "APPROVED").count() as u64;
    let your_review = reviews.iter().find(|r| r["author"]["login"] == me).map(|r| YourReview { approved: r["state"] == "APPROVED", at_ms: time(&r["submittedAt"]) });
    let decision = enum_of::<ReviewDecision>(&p["reviewDecision"]);
    let activity_ms = nodes(&p["comments"])
        .filter(|c| is_person(&c["author"]))
        .map(|c| time(&c["createdAt"]))
        .chain(reviews.iter().map(|r| time(&r["submittedAt"])))
        .chain([pushed_ms])
        .max()
        .unwrap_or(0);
    let head = p["headRefName"].as_str().unwrap_or("");
    let title = p["title"].as_str().unwrap_or("");
    let cross_repo = p["isCrossRepository"].as_bool().unwrap_or(false);
    Some(ReviewPr {
        repo_id: repo_id.to_string(),
        number,
        title: title.to_string(),
        url: p["url"].as_str().unwrap_or("").to_string(),
        author: p["author"]["login"].as_str().unwrap_or("").to_string(),
        draft: p["isDraft"].as_bool().unwrap_or(false),
        why: yours.unwrap_or_else(|| why(direct.contains(&number), any.contains(&number), your_review, pushed_ms, decision)),
        cross_repo,
        branch: if cross_repo { format!("review/{number}") } else { head.to_string() },
        head_oid: p["headRefOid"].as_str().unwrap_or("").to_string(),
        review_decision: decision,
        checks: enum_of::<CheckState>(&commit["statusCheckRollup"]["state"]),
        additions: p["additions"].as_u64().unwrap_or(0),
        deletions: p["deletions"].as_u64().unwrap_or(0),
        activity_ms,
        tickets: tickets(&[head, title]),
        approvals,
        comments: p["comments"]["totalCount"].as_u64().unwrap_or(0),
        conflicts: p["mergeable"] == "CONFLICTING",
        created_ms: time(&p["createdAt"]),
        merged_ms: p["mergedAt"].as_str().and_then(utc_ms),
    })
}

/// The open pull requests, yours as `Mine`, then yours that merged in the last `MERGED_FOR_MS`.
pub fn parse(repo_id: &str, now_ms: u64, data: &Value) -> Vec<ReviewPr> {
    let me = data["viewer"]["login"].as_str().unwrap_or("");
    let (direct, any) = (numbers(&data["direct"]), numbers(&data["any"]));
    let mine = |p: &&Value| !me.is_empty() && p["author"]["login"] == me;
    let open = nodes(&data["repository"]["pullRequests"]).filter_map(|p| review_pr(repo_id, me, &direct, &any, p, mine(&p).then_some(ReviewWhy::Mine)));
    let recent = |p: &&Value| p["mergedAt"].as_str().and_then(utc_ms).is_some_and(|at| now_ms.saturating_sub(at) < MERGED_FOR_MS);
    let merged = nodes(&data["merged"]).filter(mine).filter(recent).filter_map(|p| review_pr(repo_id, me, &direct, &any, p, Some(ReviewWhy::Merged)));
    open.chain(merged).collect()
}

/// Tomo keeps the branch of a review worktree up to date. Your own branch and a merged one are yours to move.
pub fn follows_upstream(pr: &ReviewPr) -> bool {
    !matches!(pr.why, ReviewWhy::Mine | ReviewWhy::Merged)
}

pub fn data_of(out: std::io::Result<Output>) -> Result<Value, String> {
    let o = match out {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Err("gh is not installed".into()),
        Err(e) => return Err(e.to_string()),
        Ok(o) => o,
    };
    let body: Value = serde_json::from_slice(&o.stdout).unwrap_or(Value::Null);
    let graphql_error = body["errors"][0]["message"].as_str().map(str::to_string);
    match (o.status.success(), graphql_error) {
        (true, None) if body["data"].is_object() => Ok(body["data"].clone()),
        (_, Some(message)) => Err(message),
        _ => Err(String::from_utf8_lossy(&o.stderr).lines().next().filter(|l| !l.trim().is_empty()).unwrap_or("gh failed").to_string()),
    }
}

pub fn answer(results: Vec<Result<Vec<ReviewPr>, String>>, now_ms: u64) -> ReviewList {
    let reason = results.iter().find_map(|r| r.as_ref().err().cloned());
    let available = results.is_empty() || results.iter().any(Result::is_ok);
    let mut prs: Vec<ReviewPr> = results.into_iter().flat_map(Result::unwrap_or_default).collect();
    prs.sort_by_key(|p| (p.why, p.draft, Reverse(p.activity_ms), p.repo_id.clone(), p.number));
    ReviewList { available, reason, prs, fetched_at_ms: now_ms }
}

pub fn due(subscribed: bool, fetched_at_ms: Option<u64>, now_ms: u64) -> bool {
    subscribed && fetched_at_ms.is_none_or(|at| now_ms.saturating_sub(at) >= POLL_MS)
}

pub fn fresh(list: Option<&ReviewList>, now_ms: u64) -> bool {
    list.is_some_and(|l| l.available && now_ms.saturating_sub(l.fetched_at_ms) < FRESH_MS)
}

pub fn changed(before: Option<&ReviewList>, after: &ReviewList) -> bool {
    before.is_none_or(|b| (b.available, &b.reason, &b.prs) != (after.available, &after.reason, &after.prs))
}

#[derive(Debug, PartialEq)]
pub struct HeadRefs {
    pub refspec: String,
    pub tracking: String,
}

/// A pull request from a fork has no branch in `origin`, so it comes from the `refs/pull` ref of GitHub.
pub fn head_refs(pr: &ReviewPr) -> HeadRefs {
    let (source, tracking) = match pr.cross_repo {
        true => (format!("refs/pull/{}/head", pr.number), format!("refs/remotes/origin/pr/{}", pr.number)),
        false => (format!("refs/heads/{}", pr.branch), format!("refs/remotes/origin/{}", pr.branch)),
    };
    HeadRefs { refspec: format!("+{source}:{tracking}"), tracking }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const ME: &str = "you";
    const EARLY: &str = "2026-10-01T10:00:00Z";
    const LATE: &str = "2026-10-02T10:00:00Z";

    fn pr(number: u64, author: &str, extra: Value) -> Value {
        let mut v = json!({
            "number": number, "title": format!("ENG-{number} Fix the thing"), "url": format!("https://github.com/acme/acme/pull/{number}"),
            "isDraft": false, "headRefName": format!("eng-{number}"), "headRefOid": "abc", "isCrossRepository": false,
            "additions": 10, "deletions": 2, "reviewDecision": null,
            "author": { "login": author, "__typename": "User" },
            "commits": { "nodes": [{ "commit": { "committedDate": EARLY, "statusCheckRollup": { "state": "SUCCESS" } } }] },
            "latestReviews": { "nodes": [] },
            "comments": { "nodes": [] },
        });
        v.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
        v
    }

    fn data(prs: Vec<Value>, direct: &[u64], any: &[u64]) -> Value {
        merged_data(prs, vec![], direct, any)
    }

    fn merged_data(prs: Vec<Value>, merged: Vec<Value>, direct: &[u64], any: &[u64]) -> Value {
        let found = |ns: &[u64]| json!({ "nodes": ns.iter().map(|n| json!({ "number": n })).collect::<Vec<_>>() });
        json!({ "viewer": { "login": ME }, "repository": { "pullRequests": { "nodes": prs } }, "merged": { "nodes": merged }, "direct": found(direct), "any": found(any) })
    }

    const NOW: u64 = 1_791_626_400_000;

    fn review(login: &str, kind: &str, state: &str, at: &str) -> Value {
        json!({ "author": { "login": login, "__typename": kind }, "state": state, "submittedAt": at })
    }

    #[test]
    fn a_direct_request_wins_then_a_push_after_your_review_then_a_team_request() {
        let yours = |state: &str, at_ms| Some(YourReview { approved: state == "APPROVED", at_ms });
        assert_eq!(why(true, true, yours("CHANGES_REQUESTED", 5), 9, None), ReviewWhy::Requested);
        assert_eq!(why(false, true, yours("COMMENTED", 5), 9, None), ReviewWhy::NewCommits);
        assert_eq!(why(false, false, yours("APPROVED", 5), 9, Some(ReviewDecision::Approved)), ReviewWhy::Approved, "a push after an approval asks for nothing");
        assert_eq!(why(false, true, yours("COMMENTED", 9), 5, None), ReviewWhy::TeamRequested);
        assert_eq!(why(false, false, yours("CHANGES_REQUESTED", 9), 5, None), ReviewWhy::Reviewed);
        assert_eq!(why(false, false, None, 5, Some(ReviewDecision::Approved)), ReviewWhy::Approved);
        assert_eq!(why(false, false, None, 5, None), ReviewWhy::Other);
    }

    #[test]
    fn parse_marks_your_own_pull_request_and_reads_each_fact() {
        let answer = data(vec![pr(1, ME, json!({})), pr(2, "ana", json!({ "reviewDecision": "CHANGES_REQUESTED", "isDraft": true }))], &[2], &[2]);
        let prs = parse("r", NOW, &answer);
        assert_eq!(prs.iter().map(|p| (p.number, p.why)).collect::<Vec<_>>(), vec![(1, ReviewWhy::Mine), (2, ReviewWhy::Requested)]);
        let p = &prs[1];
        assert_eq!((p.number, p.author.as_str(), p.why, p.draft), (2, "ana", ReviewWhy::Requested, true));
        assert_eq!((p.branch.as_str(), p.review_decision, p.checks), ("eng-2", Some(ReviewDecision::ChangesRequested), Some(CheckState::Success)));
        assert_eq!((p.additions, p.deletions, p.tickets.clone()), (10, 2, vec!["ENG-2".to_string()]));
    }

    #[test]
    fn approvals_comments_conflicts_and_the_open_time_come_from_the_answer() {
        let reviews = json!({ "nodes": [review("bo", "User", "APPROVED", EARLY), review("cy", "User", "COMMENTED", EARLY), review("ci", "Bot", "APPROVED", EARLY)] });
        let p = pr(9, "ana", json!({ "latestReviews": reviews, "mergeable": "CONFLICTING", "createdAt": EARLY, "comments": { "totalCount": 7, "nodes": [] } }));
        let got = &parse("r", NOW, &data(vec![p, pr(10, "ana", json!({ "mergeable": "MERGEABLE" }))], &[], &[]));
        assert_eq!((got[0].approvals, got[0].comments, got[0].conflicts, got[0].created_ms), (1, 7, true, utc_ms(EARLY).unwrap()));
        assert_eq!((got[1].approvals, got[1].comments, got[1].conflicts, got[1].merged_ms), (0, 0, false, None));
    }

    #[test]
    fn only_your_pull_requests_that_merged_in_the_last_days_stay() {
        assert_eq!(utc_ms("2026-10-10T10:00:00Z"), Some(NOW));
        let merged = vec![pr(20, ME, json!({ "mergedAt": "2026-10-09T10:00:00Z" })), pr(21, ME, json!({ "mergedAt": "2026-10-02T10:00:00Z" })), pr(22, "ana", json!({ "mergedAt": "2026-10-09T10:00:00Z" }))];
        let prs = parse("r", NOW, &merged_data(vec![], merged, &[], &[]));
        assert_eq!(prs.iter().map(|p| (p.number, p.why)).collect::<Vec<_>>(), vec![(20, ReviewWhy::Merged)]);
        assert!(prs[0].merged_ms.is_some() && !follows_upstream(&prs[0]));
    }

    #[test]
    fn the_merged_pull_requests_come_from_a_search_for_yours() {
        assert_eq!(merged_search("acme/acme"), "is:pr is:merged repo:acme/acme author:@me sort:updated-desc");
        assert!(QUERY.contains("merged: search(query: $merged"), "not the newest merged pull requests of all authors");
        assert!(!QUERY.contains("states: MERGED"));
    }

    #[test]
    fn activity_is_the_newest_push_or_word_of_a_person_and_a_bot_does_not_count() {
        let bot_late = pr(3, "ana", json!({ "comments": { "nodes": [{ "author": { "login": "ci", "__typename": "Bot" }, "createdAt": LATE }] } }));
        let person_late = pr(4, "ana", json!({ "latestReviews": { "nodes": [review("bo", "User", "COMMENTED", LATE)] } }));
        let prs = parse("r", NOW, &data(vec![bot_late, person_late], &[], &[]));
        assert_eq!(prs[0].activity_ms, utc_ms(EARLY).unwrap());
        assert_eq!(prs[1].activity_ms, utc_ms(LATE).unwrap());
    }

    #[test]
    fn a_bot_review_is_not_your_review_and_your_old_review_sees_the_new_push() {
        let pushed = json!({ "commits": { "nodes": [{ "commit": { "committedDate": LATE, "statusCheckRollup": null } }] } });
        let mut again = pr(5, "ana", pushed);
        again["latestReviews"] = json!({ "nodes": [review(ME, "User", "CHANGES_REQUESTED", EARLY)] });
        let bot = pr(6, "ana", json!({ "latestReviews": { "nodes": [review(ME, "Bot", "COMMENTED", EARLY)] }, "reviewDecision": "SOMETHING_NEW" }));
        let prs = parse("r", NOW, &data(vec![again, bot], &[], &[]));
        assert_eq!((prs[0].why, prs[0].checks), (ReviewWhy::NewCommits, None));
        assert_eq!((prs[1].why, prs[1].review_decision), (ReviewWhy::Other, None), "an unknown decision is no decision");
    }

    #[test]
    fn a_pull_request_from_a_fork_gets_a_review_branch_and_its_pull_ref() {
        let prs = parse("r", NOW, &data(vec![pr(7, "ana", json!({ "isCrossRepository": true, "headRefName": "main" }))], &[], &[]));
        assert_eq!(prs[0].branch, "review/7");
        assert_eq!(head_refs(&prs[0]), HeadRefs { refspec: "+refs/pull/7/head:refs/remotes/origin/pr/7".into(), tracking: "refs/remotes/origin/pr/7".into() });
        let same = parse("r", NOW, &data(vec![pr(8, "ana", json!({}))], &[], &[]));
        assert_eq!(head_refs(&same[0]).tracking, "refs/remotes/origin/eng-8");
    }

    #[test]
    fn the_list_puts_the_most_urgent_first_a_draft_last_in_its_group_then_the_newest() {
        let at = |n: u64, why: ReviewWhy, draft: bool, activity_ms: u64| ReviewPr { why, draft, activity_ms, ..parse("r", NOW, &data(vec![pr(n, "ana", json!({}))], &[], &[]))[0].clone() };
        let list = answer(
            vec![Ok(vec![at(1, ReviewWhy::Other, false, 9), at(2, ReviewWhy::Requested, true, 9), at(3, ReviewWhy::Requested, false, 1)]), Ok(vec![at(4, ReviewWhy::Requested, false, 5)])],
            100,
        );
        assert_eq!(list.prs.iter().map(|p| p.number).collect::<Vec<_>>(), vec![4, 3, 2, 1]);
        assert!(list.available && list.reason.is_none());
    }

    #[test]
    fn one_failed_repository_keeps_the_others_and_every_failure_makes_it_unavailable() {
        let some = answer(vec![Err("HTTP 502".into()), Ok(vec![])], 1);
        assert_eq!((some.available, some.reason.as_deref()), (true, Some("HTTP 502")));
        let none = answer(vec![Err("gh is not installed".into())], 1);
        assert!(!none.available);
        assert!(answer(vec![], 1).available, "no GitHub repository is an empty list, not a failure");
    }

    #[test]
    fn data_of_reads_the_data_or_the_first_error() {
        let run = |code: i32, stdout: &str, stderr: &str| -> std::io::Result<Output> {
            use std::os::unix::process::ExitStatusExt;
            Ok(Output { status: std::process::ExitStatus::from_raw(code << 8), stdout: stdout.into(), stderr: stderr.into() })
        };
        assert_eq!(data_of(run(0, r#"{"data":{"viewer":{}}}"#, "")).unwrap(), json!({ "viewer": {} }));
        assert_eq!(data_of(run(1, r#"{"errors":[{"message":"Could not resolve to a Repository"}]}"#, "gh: error")).unwrap_err(), "Could not resolve to a Repository");
        assert_eq!(data_of(run(4, "", "gh: To get started, run gh auth login\n")).unwrap_err(), "gh: To get started, run gh auth login");
        assert_eq!(data_of(Err(std::io::Error::from(std::io::ErrorKind::NotFound))).unwrap_err(), "gh is not installed");
    }

    #[test]
    fn the_poll_asks_only_for_a_subscribed_client_and_an_old_or_missing_list() {
        assert!(due(true, None, 0) && due(true, Some(0), POLL_MS) && !due(true, Some(1), POLL_MS) && !due(false, None, 0));
    }

    #[test]
    fn a_young_available_list_is_fresh_and_only_a_new_fact_is_a_change() {
        let list = answer(vec![Ok(vec![])], 1_000);
        assert!(fresh(Some(&list), 1_000 + FRESH_MS - 1) && !fresh(Some(&list), 1_000 + FRESH_MS) && !fresh(None, 0));
        assert!(!changed(Some(&list), &ReviewList { fetched_at_ms: 9_999, ..list.clone() }));
        assert!(changed(Some(&list), &ReviewList { reason: Some("x".into()), ..list.clone() }) && changed(None, &list));
    }
}
