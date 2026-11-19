# GitHub

The GitHub addon shows the pull requests of a worktree: the one of the branch
that the worktree has now, and the ones of the branches that it had in the
last 30 days. It also lists the open pull requests of other people for review,
and checks one out in a worktree on request. It reads GitHub with the GitHub
CLI (`gh`). Tomo does not manage pull requests. Log in with `gh auth login`
first.

The earlier branches come from the reflog of the worktree's HEAD
(`crates/tomod/src/trail.rs`). Each worktree has its own reflog, so one
worktree that worked on three tickets shows three pull requests, and its
neighbor shows none of them. A branch counts as touched when the worktree
checked it out, left it, or made a commit on it.

## What it shows

| Place | What |
|---|---|
| Right inspector, section `pull request` | number, title (a click opens the URL), state, draft, review decision, check counts, and the merge state when it is not `mergeable`. `refresh` asks again. |
| Right rail, `Pull request` button | `×` for failed checks, else `✓` for a merged pull request |
| Name line link (sidebar row, Home) | the pull request icon and `#412`. The icon is green when open, gray as a draft, purple when merged, red when closed or when a check fails. The hover card adds the title, the state, the checks, and the review. |
| Repo avatar (sidebar, Home) | the image of the owner, for an `origin` remote on `github.com` |
| Hook | `github.pr_merged`, with the same rule as the activity event; see [../hooks.md](../hooks.md) |
| Activity | one `pr_merged` event when an answer shows a merged pull request and the cached answer did not |
| Town history | the `pr` field: the cached pull request, else the newest `pr_merged` event |
| Home, card `Pull requests for you` | the open pull requests in each repository of Tomo that has a GitHub `origin`, and yours that merged in the last 7 days. See [Reviews](#reviews). |
| CLI | `tomo pr [worktree] [--json]`, `tomo reviews [--refresh]`, and `tomo review-open <repo> <number>` (see [cli.md](../cli.md#pr)) |

## Reviews

The pull requests are a card on Home, beside "Since you left" on the All
view. There is no Reviews view: the palette command `Pull requests to
review` opens Home at the card. The head says `Pull requests for you` and
how many. The groups follow who acts next:

| Group | A pull request is here when |
|---|---|
| needs your review | `asked you`: the author asked you by name.<br>`new commits`: the author pushed after your last review, and that review did not approve.<br>`asked your team`: the author asked a team that you are in. |
| your pull requests | you wrote it, and it is open (`why: mine`) |
| recently merged | you wrote it, and it merged in the last 7 days (`why: merged`), the newest first. A search (`is:pr is:merged author:@me`) finds them, so the pull requests of other authors do not fill the page. |
| other open pull requests | you reviewed it, it has approval, or it does not involve you. |

The card lists the first two groups, the ones for you. The other two wait
behind `Show N more`. In a group, a draft comes after the others, then the
newest activity comes first. Activity is the last commit, or the last
comment or review of a person; a bot does not count.

A row shows the author's two letters, the title, then the number, the repo,
and the age: the last activity, or when it merged. The number is red for a
problem, amber when it waits for you, and green when approved. The tooltip
adds the author, why it is here, and the facts, the worst first:
`conflicts`, `changes asked`, the checks, the approvals, the comments, and
`draft`. The button at the right says what happens:

- `Review in a space` for the pull request of another person.
- `Fix in a space` for your own.
- `Go to space` when a space has its branch already.

- A click on the row, or Return, opens it on GitHub.
- The button, or `r` on the row, calls `review_open`, then starts Claude in
  a new tab of that space with a review prompt. On your own pull request,
  the prompt asks to fix the review comments and the failed checks. When
  the space existed and an agent runs in it, Tomo only opens the space. A
  merged pull request has no button, and `review_open` refuses it.
- Up and Down move between the rows.
- The refresh button calls `review_list` with `refresh: true`. The rows
  stay while it runs; the head says `Updating`.
- While the list loads, three skeleton rows show.
- Without a gh login, one line says `Log in to GitHub to see reviews`, with
  the command `gh auth login`; a click copies it. Without gh, the line says
  `Install gh to see reviews`, with `brew install gh`. Another reason shows
  as `GitHub is not available: …`.
- With nothing for you, the card is one quiet line: `No pull requests need
  you.`

The "since you left" summary on Home gets a line for a review that someone
asked for after the mark, for a pull request of yours that opened, and for
one that merged when no `pr_merged` event told it already.

`review_open` fetches the head of the pull request from `origin` and makes a
worktree on the review branch. The review branch is the head branch. For a
pull request from a fork, it is `review/<number>`, from
`refs/pull/<number>/head`. The new worktree fires `worktree.created`, so its
setup starts only on this call. When a worktree has the review branch
already, the call fast-forwards it and opens it. A worktree with a change to
a tracked file does not move. Tomo does not move the branch of your own pull
request: `review_open` and the review poll leave it as it is.

A closed pull request leaves the list, and a merged one leaves it after 7
days. Its worktree stays, and you archive it when you want.

## Calls and events

```json
{ "method": "pr_status", "params": { "worktree_id": "…" } }
```

The result is `PrStatusResult { available, reason, pr, prs }`:

- `gh` is not on `PATH`: `available: false`, reason `gh is not installed`.
- `gh` fails: `available: false`, the reason is the first line of its error output.
- The branch has no pull request: `available: true`, `pr: null`.
- `prs` holds every pull request that the call found, `pr` among them, each
  with its `head`, `updated_at_ms`, and `touched_ms` (the last time that this
  worktree touched the head). The newest by `touched_ms` or `updated_at_ms`
  comes first.

The call runs `gh pr view` for the branch now, read from the HEAD file of the
worktree, and then `gh pr list --head <branch> --state all --limit 5` for
each earlier branch, at most five, in parallel. The trail leaves out the base
branch (the one that `origin/HEAD` names, else `main` and `master`), because
every work branch leaves it, and a pull request whose head is the base is a
release, not work of this worktree. `--head` matches the branch name in every
fork, so a pull request from a fork counts only when the fork belongs to the
owner of the repository's `origin`. When `gh pr view` fails, the call asks
about no earlier branch.

A hook that waits for one of the old tags never runs now. The first
`pr_status` call shows a diagnostic for each one, with the event to use.

The daemon emits `pr_changed { worktree_id, pr, prs }` when a new pull request
is not equal to the cached one. A new fetch of an open pull request always
differs, because `fetched_at_ms` changes. The first answer for a worktree
after a daemon start always emits the event.

```json
{ "method": "review_list", "params": { "refresh": false } }
{ "method": "review_open", "params": { "repo_id": "…", "number": 412 } }
```

`review_list` gives `ReviewList { available, reason, prs, fetched_at_ms }`,
the most urgent first. Each `ReviewPr` has its `why`, its review `branch`,
`head_oid`, `review_decision`, the state of the `checks`, the size, and
`activity_ms`. The call makes one `gh api graphql` request for each
repository with a GitHub `origin` (`reviews.graphql`). The request gets the
100 newest open pull requests. Two searches, `user-review-requested:@me` and
`review-requested:@me`, tell a request to you from a request to a team.
A repository that fails gives the `reason`, and the list keeps the others.
The list is `available: false` only when every repository fails.

`review_open` gives `ReviewOpened { worktree_id, created }`. It answers only
for a pull request in the last list.

The daemon emits `reviews_changed { reviews }` when a new list differs from
the cached one in more than its fetch time.

## Tags

The addon writes no tags. Older versions wrote one of `draft`, `review`,
`changes-requested`, `approved`, `merged`, and `closed`. The first start of
this version removes those six tags from every worktree, one time. A tag that
you set after that stays.

## Background work

`gh` runs inside a `pr_status` or `review_list` call, and in the review poll.
`pr_status` uses the cache instead when the cache has a pull request that is
less than 60 s old. An answer without a pull request is not cached, so the
next call runs `gh` again. `review_list` uses a list that is less than 60 s
old, unless `refresh` is on.

The review poll checks every 30 s. It asks GitHub again when a client is
subscribed and the list is 5 min old or more. After each new list, it
fetches the head of each open pull request of another person whose review
worktree is behind. If no tracked file has a change, it fast-forwards the
worktree. Any worktree
on the review branch counts, also one that you made by hand. Each list costs
one GraphQL point for each repository.

| Caller | When it calls `pr_status` |
|---|---|
| The inspector section | when it mounts, when the worktree or its branch changes, every 120 s while it stays mounted, and on `refresh` |
| `tomo pr` | once, when the user runs it |

| Caller | When it calls `review_list` |
|---|---|
| The GUI | on each `subscribe` snapshot, when Home shows the section, and on its refresh button (`refresh: true`) |
| `tomo reviews` | once, when the user runs it |

The inspector section mounts only while the right inspector is open on a
worktree whose directory exists. The rail marker, the row link, and the
town history read cached data only. They start no work. So a row shows a
pull request link only for a worktree whose pull request the session
already knows. The repo avatar loads its image from `github.com` in the
webview when a repo row renders.

Milestone 2 kept the `pr_status` triggers. It added no work.

## State

The cache is in memory in the per-daemon addon state: `addons::State.github`
(type `github::Cache` in `crates/tomod/src/addons/github/mod.rs`): one answer
for each worktree id in `prs`, and the last review list in `reviews`. A
daemon restart empties it. The addon owns no table. The `activity` table
keeps the `pr_merged` rows.

Known limits, unchanged by the extraction:

- An archive, a move, or a restore does not clear or move the cache entry.
- The cache does not survive a restart, but the activity does: a merge that
  the activity has for the same worktree and pull request in the last year
  is not recorded again and does not fire the hook again.
  `scripts/torture/github.sh` reports this as a known limitation.

## Code boundary

GitHub is an addon. Core does not import it. See [../addons.md](../addons.md).

```text
crates/tomo-proto/src/addons/github.rs   PullRequest, PrStatusResult, GitHubActivity, the Review types
crates/tomod/src/addons/github/mod.rs    gh pr view and list, the cache, pr_status, known_pr
crates/tomod/src/addons/github/model.rs  parse, answer, freshness, change and merge rules, known_pr
crates/tomod/src/addons/github/reviews.rs       review_list, review_open, the review poll and its fast-forward
crates/tomod/src/addons/github/review_model.rs  the review query, parse, group, order, and freshness rules
app/src/addons/github/index.ts           the Addon value: inspector section, row link, repo avatar, the Home section, frame reducer
app/src/addons/github/                   PrSection.tsx, Avatar.tsx, model.ts, state.ts, activity.ts, github.test.tsx
app/src/addons/github/                   Reviews.tsx, reviewModel.ts, reviews.css, reviews.test.tsx
```

GitHub joins Core and the other addons at these points only:

- `dispatch.rs`: the `pr_status`, `review_list`, and `review_open` arms, `is_slow`,
  and `town_pr`, which gives Towns the pull request through `github::known_pr`.
- `addons::start`: the review poll.
- The GUI slots `views`, `commands`, `inspectorSections`, `worktreeLinks`,
  `repoAvatar`, `onSnapshot`, and `onFrame`.
- The `prs` and `reviews` keys on the client `State`, which `state.ts` and
  `reviewModel.ts` declare through module augmentation.
- Registration lines:
  - in `tomo-proto`: `Call::PrStatus`, `Call::ReviewList`, `Call::ReviewOpen`,
    `Event::PrChanged`, and `Event::ReviewsChanged`
  - the `builtins` entry, and the entry in `app/src/addons/activity.ts`
  - the `tomo pr`, `tomo reviews`, and `tomo review-open` CLI blocks
  - `github` in `scripts/torture/run-all.sh`

The `.pr-*` and `.check-*` classes stay in `styles/base.css` and
`styles/layout.css`, because they share rules with the core status classes.

## Tests

- `crates/tomod/src/addons/github/model.rs`: the parse, every `gh` outcome,
  freshness, the change and merge rules, the merge event, and `known_pr`.
- `crates/tomod/src/addons/github/review_model.rs`:
  - the group rules, the parse, and activity without bots
  - the fork branch and refspec, the order, and a failed repository
  - the poll, freshness, and change rules
- `app/src/addons/github/github.test.tsx`: the section and its 120 s poll,
  the rail marker, the row link and its hover card facts, the repo avatar,
  and the owner parse.
- `app/src/addons/github/reviews.test.tsx`: the groups, the count, the
  review worktree, the view and its check-out, and the sidebar count.
- `scripts/torture/github.sh`: a fake `gh` answers from files. The script
  checks the parse, the cache, `pr_changed`, `pr_merged`, the town history,
  `tomo pr`, and the `Repo` shape. It stops if the daemon does not run the
  fake.
