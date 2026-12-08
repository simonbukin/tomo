use serde_json::Value;
use tomo_proto::*;

fn emit_json<T: serde::Serialize>(v: &T) {
    println!("{}", serde_json::to_string_pretty(v).unwrap_or_default());
}

pub fn value(v: &Value, json: bool) {
    if json {
        println!("{}", serde_json::to_string_pretty(v).unwrap_or_default());
    } else {
        println!("{v}");
    }
}

fn human_bytes(b: u64) -> String {
    const GB: f64 = 1024.0 * 1024.0 * 1024.0;
    const MB: f64 = 1024.0 * 1024.0;
    let b = b as f64;
    if b >= GB {
        format!("{:.1} GB", b / GB)
    } else if b >= MB {
        format!("{:.0} MB", b / MB)
    } else {
        format!("{:.0} KB", b / 1024.0)
    }
}

pub fn status(s: &Status, json: bool) {
    if json {
        return emit_json(s);
    }
    println!("tomod {} pid {} session {}", s.version, s.daemon_pid, s.session_id);
    println!("socket   {}", s.socket_path.display());
    println!("data     {}", s.data_dir.display());
    println!("repos {}  worktrees {}  panes {} ({} live)  agents {}  clients {}", s.repos, s.worktrees, s.panes, s.live_panes, s.agents, s.clients);
    integrations(&s.integrations, false);
}

pub fn integrations(i: &Integrations, json: bool) {
    if json {
        return emit_json(i);
    }
    let mark = |b: bool| if b { "installed" } else { "not installed" };
    println!("hooks    claude {}  codex {}  pi {}  opencode {}", mark(i.claude_hooks), mark(i.codex_hooks), mark(i.pi_extension), mark(i.opencode_plugin.unwrap_or(false)));
}

pub fn repos(repos: &[Repo], json: bool) {
    if json {
        return emit_json(&repos);
    }
    for r in repos {
        println!("{}  {}  {}{}", r.id, r.name, r.path.display(), if r.exists { "" } else { "  (missing)" });
    }
}

pub fn worktrees(ws: &[Worktree], repos: &[Repo], agents: &[AgentPresence], json: bool) {
    if json {
        return emit_json(&ws);
    }
    for w in ws {
        let repo = if w.kind == SpaceKind::Loose { "loose" } else { repos.iter().find(|r| r.id == w.repo_id).map(|r| r.name.as_str()).unwrap_or("?") };
        let tags = if w.metadata.tags.is_empty() { String::new() } else { format!(" #{}", w.metadata.tags.join(" #")) };
        let branch = if w.detached { "detached".to_string() } else { w.branch.clone().unwrap_or_default() };
        let dirty = w.git.as_ref().map_or("", |g| if g.dirty { " *" } else { "" });
        let missing = if w.archived_at_ms.is_some() {
            " (archived)"
        } else if w.exists {
            ""
        } else {
            " (missing)"
        };
        println!("{}  {} / {}{}  {}{}{}", w.id, repo, w.name, tags, branch, dirty, missing);
        println!("    {}", w.path.display());
        for a in agents.iter().filter(|a| a.worktree_id == w.id) {
            println!("    {} {:<8} {:?}", a.state.glyph(), a.kind.label(), a.state);
        }
    }
}

pub fn metadata(m: &WorktreeMetadata, json: bool) {
    if json {
        return emit_json(m);
    }
    println!("display_name {}", m.display_name.as_deref().unwrap_or("-"));
    println!("tags         {}", if m.tags.is_empty() { "-".to_string() } else { m.tags.join(", ") });
}

fn sleep_note(sleep: Option<Sleep>) -> &'static str {
    match sleep {
        Some(Sleep::Asleep) => " (asleep)",
        Some(Sleep::Waking) => " (waking)",
        None => "",
    }
}

pub fn panes(panes: &[Pane], json: bool) {
    if json {
        return emit_json(&panes);
    }
    for p in panes {
        let agent = p.agent.as_ref().map(|a| format!("  {} {}{}", a.state.glyph(), a.kind.label(), sleep_note(a.sleep))).unwrap_or_default();
        let state = if p.live { "live" } else { "exited" };
        println!("{}  tab {}  wt {}  {:<8} pid {:<6} {:?}  {}{}", p.id, p.tab_id, p.worktree_id, state, p.pid.unwrap_or(0), p.origin, p.title, agent);
        println!("    {}", p.cwd.display());
    }
}

pub fn pane_result(v: &Value, json: bool) {
    if json {
        return value(v, true);
    }
    if let Some(id) = v["pane"]["id"].as_str() {
        println!("{id}");
    }
}

pub fn message_sent(to: &str, v: &Value, json: bool) {
    if json {
        return value(v, true);
    }
    match v["pane_id"].as_str() {
        Some(pane) => println!("sent to {to} (pane {pane})"),
        None => println!("sent to {to}"),
    }
}

pub fn agents(agents: &[AgentPresence], json: bool) {
    if json {
        return emit_json(&agents);
    }
    for a in agents {
        println!(
            "{} {:<8} {:<8} pane {}  wt {}  session {}",
            a.state.glyph(),
            a.kind.label(),
            format!("{:?}", a.state).to_lowercase(),
            a.pane_id,
            a.worktree_id,
            a.session_ref.as_deref().unwrap_or("-")
        );
    }
}

pub fn spawn(r: &SpawnResult, json: bool) {
    if json {
        return emit_json(r);
    }
    println!("pane {}  tab {}  worktree {}", r.pane.id, r.tab.id, r.pane.worktree_id);
    if let Some(a) = &r.agent {
        println!("{} {}  session {}", a.state.glyph(), a.kind.label(), a.session_ref.as_deref().unwrap_or("-"));
    }
}

pub fn ps(procs: &[ProcessInfo], ws: &[Worktree], json: bool) {
    if json {
        return emit_json(&procs);
    }
    let mut current: Option<&str> = None;
    for p in procs {
        let wt = p.worktree_id.as_deref().unwrap_or("-");
        if current != Some(wt) {
            current = Some(wt);
            let name = ws.iter().find(|w| w.id == wt).map(|w| w.name.clone()).unwrap_or_else(|| wt.to_string());
            let total: u64 = procs.iter().filter(|q| q.worktree_id.as_deref() == Some(wt)).map(|q| q.rss_bytes).sum();
            println!("{name}  ({})", human_bytes(total));
        }
        let indent = "  ".repeat(p.depth as usize + 1);
        let own = match p.ownership {
            Ownership::Owned => "",
            Ownership::Observed => " (observed)",
            Ownership::Unknown => " (unknown)",
        };
        println!("{indent}{:<7} {:>5.1}% {:>8}  {}{}", p.pid, p.cpu_percent, human_bytes(p.rss_bytes), truncate(&p.cmd, 70), own);
    }
}

fn truncate(s: &str, n: usize) -> String {
    if s.chars().count() <= n {
        s.to_string()
    } else {
        format!("{}...", s.chars().take(n.saturating_sub(3)).collect::<String>())
    }
}

pub fn towns(towns: &[Town], unlocks: &[TownUnlock], only_unlocked: bool, json: bool) {
    let rows: Vec<(&Town, Option<&TownUnlock>)> =
        towns.iter().map(|t| (t, unlocks.iter().find(|u| u.slug == t.slug))).filter(|(_, u)| !only_unlocked || u.is_some()).collect();
    if json {
        let v: Vec<Value> = rows.iter().map(|(t, u)| serde_json::json!({ "town": t, "unlock": u })).collect();
        return emit_json(&v);
    }
    for (t, u) in rows {
        let when = u.map(|u| format!("  unlocked {}", u.unlocked_at_ms)).unwrap_or_default();
        println!("{:<28} {:<16} {:<8} {:<12} {:<9}{}", t.slug, t.name, t.ja, t.pref, t.rarity, when);
    }
}

pub fn attention(items: &[AttentionItem], json: bool) {
    if json {
        return emit_json(&items);
    }
    for i in items {
        let seen = if i.resolved_at_ms.is_some() {
            "done"
        } else if i.viewed_at_ms.is_some() {
            "seen"
        } else {
            "NEW "
        };
        let kind = format!("{:?}", i.kind).to_lowercase();
        let url = i.url.as_deref().map(|u| format!("  {u}")).unwrap_or_default();
        println!("{}  {seen}  {:<10} {:?}  wt {}  pane {}  {}{url}", i.id, kind, i.level, i.worktree_id, i.pane_id.as_deref().unwrap_or("-"), i.message);
    }
}

pub fn attention_item(item: &AttentionItem, json: bool) {
    if json {
        return emit_json(item);
    }
    attention(std::slice::from_ref(item), false);
}

pub fn runtime(list: &[RuntimeEndpoint], json: bool) {
    if json {
        return emit_json(&list);
    }
    if list.is_empty() {
        println!("no listening ports in Tomo panes");
    }
    for e in list {
        println!(
            "{:<6} {:<9} {:<7} {:<16} {:<14} {}",
            e.port,
            e.summary(),
            e.pid,
            truncate(&e.process, 16),
            e.action_id.as_deref().unwrap_or("-"),
            e.pane_id.as_deref().unwrap_or("-")
        );
    }
}

pub fn lines(rows: &[String], json: bool) {
    if json {
        return emit_json(&rows);
    }
    let end = rows.iter().rposition(|r| !r.trim().is_empty()).map_or(0, |i| i + 1);
    rows[..end].iter().for_each(|r| println!("{r}"));
}

pub fn spaces(spaces: &[Worktree], repos: &[Repo], json: bool) {
    if json {
        return emit_json(&spaces);
    }
    let width = spaces.iter().map(|w| w.name.len()).max().unwrap_or(0);
    spaces.iter().for_each(|w| {
        let place = match w.kind {
            SpaceKind::Loose => machine_of(&w.id).map_or("loose".to_string(), |m| format!("loose@{m}")),
            SpaceKind::Worktree => repos.iter().find(|r| r.id == w.repo_id).map(|r| r.name.clone()).unwrap_or_default(),
        };
        let branch = w.git.as_ref().and_then(|g| g.branch.clone()).or_else(|| w.branch.clone()).unwrap_or_default();
        println!("{}  {:<width$}  {:<12} {:>2} tabs  {:<24} {}", w.id, w.name, place, w.tab_count, branch, w.path.display());
    });
}

pub fn machines(machines: &[Machine], json: bool) {
    if json {
        return emit_json(&machines);
    }
    let width = machines.iter().map(|m| m.name.len()).max().unwrap_or(0);
    machines.iter().for_each(|m| {
        let state = serde_json::to_value(m.state).ok().and_then(|v| v.as_str().map(|s| s.replace('_', " "))).unwrap_or_default();
        let about = m.problem.clone().or_else(|| m.version.as_ref().map(|v| format!("Tomo {v} on {}", m.host_name.as_deref().unwrap_or("?")))).unwrap_or_default();
        println!("{:<width$}  {:<12}  {:<24}  {}", m.name, state, m.target, about);
    });
}

pub fn port_forwarded(f: &PortForwarded, port: u16, json: bool) {
    match (json, f.local_port == port) {
        (true, _) => emit_json(f),
        (false, true) => println!("{}", f.url),
        (false, false) => println!("{}  (port {port} is in use here)", f.url),
    }
}

pub fn ports(forwards: &[PortForward], json: bool) {
    if json {
        return emit_json(&forwards);
    }
    if forwards.is_empty() {
        println!("no forwards");
    }
    forwards.iter().for_each(|f| {
        let state = serde_json::to_value(f.state).ok().and_then(|v| v.as_str().map(str::to_string)).unwrap_or_default();
        let here = f.local_port.map_or("-".to_string(), |p| format!(":{p}"));
        let about = f.url.iter().chain(&f.problem).cloned().collect::<Vec<_>>().join("  ");
        println!("{}:{:<6} {:<7} {:<9} {:<14} {}", f.machine, f.remote_port, here, state, f.worktree_id, about);
    });
}

pub fn machine_updated(name: &str, version: &str, json: bool) {
    match json {
        true => emit_json(&serde_json::json!({ "machine": name, "version": version })),
        false => println!("{name}: {version}. Its daemon starts again on the next dial."),
    }
}

pub fn insights(r: &InsightsReport, days: u64, json: bool) {
    if json {
        return emit_json(r);
    }
    print!("{}", insights_text(r, days));
}

fn insights_text(r: &InsightsReport, days: u64) -> String {
    let total: u64 = r.counts.iter().map(|c| c.count).sum();
    let head = format!("{total} events in the last {days} days\n");
    let width = r.counts.iter().map(|c| c.count.to_string().len()).max().unwrap_or(1);
    let name_width = r.counts.iter().map(|c| c.name.len()).max().unwrap_or(0);
    let used: String = r
        .counts
        .iter()
        .map(|c| {
            let sources = c.by_source.iter().map(|(s, n)| format!("{s} {n}")).collect::<Vec<_>>().join(", ");
            format!("{:>width$}  {:<name_width$}  {sources}\n", c.count, c.name)
        })
        .collect();
    let unused = if r.unused.is_empty() { String::new() } else { format!("\nnever in this time ({}):\n{}\n", r.unused.len(), r.unused.join("\n")) };
    format!("{head}{used}{unused}")
}

pub fn insight_events(events: &[InsightEvent], json: bool) {
    if json {
        return emit_json(&events);
    }
    let offset = local_offset_s();
    events.iter().for_each(|e| {
        let props = e.props.iter().map(|(k, v)| format!("{k}={}", v.as_str().map(str::to_string).unwrap_or_else(|| v.to_string()))).collect::<Vec<_>>().join(" ");
        println!("{}  {:<6} {:<28} {props}", clock(e.at_ms, offset), e.source, e.name);
    });
}

pub fn insights_table(t: &InsightsTable, json: bool) {
    if json {
        return emit_json(t);
    }
    let cell = |v: &serde_json::Value| v.as_str().map(str::to_string).unwrap_or_else(|| v.to_string());
    let widths: Vec<usize> = (0..t.columns.len()).map(|i| t.rows.iter().map(|r| cell(&r[i]).len()).chain([t.columns[i].len()]).max().unwrap_or(0)).collect();
    let line = |cells: Vec<String>| cells.iter().zip(&widths).map(|(c, w)| format!("{c:<w$}")).collect::<Vec<_>>().join("  ").trim_end().to_string();
    println!("{}", line(t.columns.clone()));
    t.rows.iter().for_each(|r| println!("{}", line(r.iter().map(cell).collect())));
    if t.truncated {
        println!("(more rows: add a LIMIT)");
    }
}

pub fn activity(list: &[ActivityEvent], json: bool) {
    if json {
        return emit_json(&list);
    }
    if list.is_empty() {
        println!("no activity");
    }
    let offset = local_offset_s();
    for e in list {
        let detail = e.detail.as_deref().map(|d| format!(" · {d}")).unwrap_or_default();
        println!("{}  {}{detail}", clock(e.occurred_at_ms, offset), e.title);
    }
}

fn local_offset_s() -> i64 {
    let out = std::process::Command::new("date").arg("+%z").output().ok();
    let text = out.map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string()).unwrap_or_default();
    let (sign, digits) = match text.split_at_checked(1) {
        Some(("-", d)) => (-1, d),
        Some((_, d)) => (1, d),
        None => return 0,
    };
    let hours: i64 = digits.get(..2).and_then(|h| h.parse().ok()).unwrap_or(0);
    let minutes: i64 = digits.get(2..4).and_then(|m| m.parse().ok()).unwrap_or(0);
    sign * (hours * 3600 + minutes * 60)
}

fn clock(at_ms: u64, offset_s: i64) -> String {
    let local = (at_ms / 1000) as i64 + offset_s;
    let of_day = local.rem_euclid(86_400);
    format!("{:02}:{:02}", of_day / 3600, (of_day % 3600) / 60)
}

pub fn pr(r: &PrStatusResult, json: bool) {
    if json {
        return emit_json(r);
    }
    match (&r.pr, &r.reason) {
        (Some(pr), _) => {
            let review = pr.review_decision.as_deref().unwrap_or("no review");
            println!("#{} {}  {}{}  {}", pr.number, pr.title, pr.state, if pr.draft { " (draft)" } else { "" }, review);
            println!("checks  {} passed  {} failed  {} pending", pr.checks_passed, pr.checks_failed, pr.checks_pending);
            println!("{}", pr.url);
        }
        (None, Some(reason)) => println!("unavailable: {reason}"),
        (None, None) => println!("no pull request for this branch"),
    }
}

fn linear_line(i: &LinearIssue) -> String {
    let assignee = i.assignee.as_deref().unwrap_or("unassigned");
    format!("{}  {}  [{}]  {}  {}\n{}", i.identifier, i.title, i.state.name, i.priority, assignee, i.url)
}

pub fn linear_issue(status: &LinearStatus, worktree_id: &str, json: bool) {
    let link = status.links.iter().find(|l| l.worktree_id == worktree_id);
    if json {
        return emit_json(&serde_json::json!({ "available": status.available, "reason": status.reason, "issue": link.map(|l| &l.issue) }));
    }
    match (link, &status.reason) {
        (Some(l), _) => println!("{}", linear_line(&l.issue)),
        (None, Some(reason)) => println!("unavailable: {reason}"),
        (None, None) => println!("no Linear issue for this branch"),
    }
}

pub fn linear_list(status: &LinearStatus, json: bool) {
    if json {
        return emit_json(status);
    }
    if let Some(reason) = &status.reason {
        println!("unavailable: {reason}");
    } else if status.links.is_empty() {
        println!("no worktree branch names a Linear issue");
    }
    for l in &status.links {
        println!("{}  {}", l.worktree_id, linear_line(&l.issue));
    }
}

pub fn reviews(list: &ReviewList, json: bool) {
    if json {
        return emit_json(list);
    }
    if let Some(reason) = &list.reason {
        println!("{}{reason}", if list.available { "warning: " } else { "unavailable: " });
    }
    for pr in &list.prs {
        let why = serde_json::to_value(pr.why).ok().and_then(|v| v.as_str().map(str::to_string)).unwrap_or_default();
        let draft = if pr.draft { " (draft)" } else { "" };
        println!("{why:<15} #{:<6} {}{draft}  @{}  +{} -{}  {}", pr.number, pr.title, pr.author, pr.additions, pr.deletions, pr.review_decision.and_then(|d| serde_json::to_value(d).ok()).and_then(|v| v.as_str().map(str::to_string)).unwrap_or("-".into()));
    }
}

pub fn review_opened(opened: &ReviewOpened, json: bool) {
    match json {
        true => emit_json(opened),
        false => println!("{}{}", opened.worktree_id, if opened.created { "  created" } else { "" }),
    }
}

pub fn main_sync(r: &MainSync, json: bool) {
    if json {
        return emit_json(r);
    }
    match r {
        MainSync::UpToDate => println!("up to date"),
        MainSync::Forwarded { commits } => println!("fast-forwarded {commits} commits"),
        MainSync::Skipped { reason } => println!("not synced: {reason}"),
        MainSync::Failed { message } => println!("sync failed: {message}"),
    }
}

pub fn linear_viewer(v: &LinearViewer, json: bool) {
    if json {
        return emit_json(v);
    }
    println!("Linear key saved for {}", v.name);
}

pub fn integration_status(list: &[IntegrationStatus], json: bool) {
    if json {
        return emit_json(&list);
    }
    for s in list {
        let level = match s.level {
            IntegrationLevel::Full => "✓ full",
            IntegrationLevel::Partial => "⚠ partial",
            IntegrationLevel::ProcessOnly => "⚠ process-only",
            IntegrationLevel::Unavailable => "× unavailable",
        };
        let caps = match (s.lifecycle, s.resume) {
            (true, true) => "lifecycle + resume",
            (false, true) => "resume only",
            (true, false) => "lifecycle only",
            (false, false) => "process heuristic",
        };
        println!("{:<8} {:<16} {}{}", s.kind.label(), level, caps, s.reason.as_deref().map(|r| format!("  ({r})")).unwrap_or_default());
    }
}

pub fn config_issues(issues: &[ConfigIssue], json: bool) {
    if json {
        return emit_json(&issues);
    }
    if issues.is_empty() {
        println!("config ok");
    }
    for i in issues {
        let level = match i.level {
            IssueLevel::Error => "error",
            IssueLevel::Warning => "warning",
        };
        println!("{level:<8} {:<20} {}", i.key, i.message);
    }
}

pub fn hook_runs(runs: &[HookRun], json: bool) {
    if json {
        return emit_json(&runs);
    }
    for r in runs {
        let status = if r.ok { "ok" } else { "FAIL" };
        println!(
            "{status:<5} {:<26} {:>6} ms  exit {:<4} {}",
            r.event,
            r.duration_ms,
            r.exit_code.map(|c| c.to_string()).unwrap_or_else(|| "-".into()),
            r.command
        );
        if !r.ok && !r.output_tail.is_empty() {
            for line in r.output_tail.lines().rev().take(3).collect::<Vec<_>>().into_iter().rev() {
                println!("      {line}");
            }
        }
    }
}

pub fn archive_result(r: &ArchiveResult, json: bool) {
    if json {
        return emit_json(r);
    }
    println!("archived {}", r.worktree_id);
    match &r.checkpoint_commit {
        Some(c) => println!("checkpoint {} tomo: archive checkpoint", &c[..c.len().min(7)]),
        None => println!("checkpoint not needed (clean)"),
    }
    if let Some(b) = &r.branch {
        println!("branch kept: {b}");
    }
}

pub fn actions(set: &ActionSet, json: bool) {
    if json {
        return emit_json(set);
    }
    for line in action_lines(set) {
        println!("{line}");
    }
}

fn action_lines(set: &ActionSet) -> Vec<String> {
    let mut lines: Vec<String> = set
        .actions
        .iter()
        .map(|a| {
            let mode = match a.mode {
                ActionMode::Pane => "pane",
                ActionMode::External => "external",
            };
            let show = match a.show {
                ActionShow::Topbar => "topbar",
                ActionShow::Menu => "menu",
            };
            format!("{:<14} {:<18} {:<9} {:<7} {}", a.id, a.label, mode, show, a.command)
        })
        .collect();
    if !set.actions.is_empty() {
        let source = if set.from_repo { "repository" } else { "worktree" };
        lines.push(format!("from the {source} .tomo.toml"));
    }
    if let Some(e) = &set.error {
        lines.push(format!("warning: {e}"));
    }
    if set.actions.is_empty() && set.error.is_none() {
        lines.push("no actions; add [[actions]] to .tomo.toml in the worktree".into());
    }
    lines
}

pub fn action_run(r: &ActionRunResult, json: bool) {
    if json {
        return emit_json(r);
    }
    match (&r.pane, r.reused) {
        (Some(p), true) => println!("{} already running in pane {}", r.action.label, p.id),
        (Some(p), false) => println!("{} started in pane {}", r.action.label, p.id),
        (None, _) => println!("{} launched", r.action.label),
    }
}

pub fn sessions(list: &[AgentSession], json: bool) {
    if json {
        return emit_json(&list.to_vec());
    }
    if list.is_empty() {
        println!("no agent sessions rooted here");
    }
    for s in list {
        let age = age(s.updated_at_ms);
        println!("{:<8} {:<38} {:>3} turns  {:<8} {}", s.kind.label().to_lowercase(), s.id, s.turns, age, s.title.as_deref().unwrap_or("-"));
    }
}

const SHORT_SESSION: usize = 10;

pub fn scanned_sessions(list: &[&ScannedSession], json: bool) {
    if json {
        return emit_json(&list);
    }
    if list.is_empty() {
        println!("no agent sessions that Tomo can import");
    }
    list.iter().for_each(|s| {
        let place = match (&s.worktree_id, s.folder_exists) {
            (_, false) => "gone",
            (Some(_), true) => "space",
            (None, true) => "new",
        };
        let id: String = s.session_id.chars().take(SHORT_SESSION).collect();
        println!("{:<8} {:<8} {:<10} {:<5}  {}  {}", age(s.updated_at_ms), s.kind.label().to_lowercase(), id, place, s.folder.display(), s.title.as_deref().unwrap_or("-"));
    });
}

pub fn imported(done: &SpaceImported, json: bool) {
    if json {
        return emit_json(done);
    }
    let agent = done.spawn.agent.as_ref().map_or("The agent", |a| a.kind.label());
    let space = if done.created { "a new space" } else { "the space" };
    println!("{agent} resumes in {space} {} ({}), tab {}", done.worktree.name, done.worktree.path.display(), done.spawn.tab.id);
}

fn age(at_ms: u64) -> String {
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0);
    let secs = now.saturating_sub(at_ms) / 1000;
    match secs {
        s if s < 60 => format!("{s}s ago"),
        s if s < 3600 => format!("{}m ago", s / 60),
        s if s < 86_400 => format!("{}h ago", s / 3600),
        s => format!("{}d ago", s / 86_400),
    }
}

fn resets_in(at_ms: u64) -> String {
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0);
    let secs = at_ms.saturating_sub(now) / 1000;
    let (d, h, m) = (secs / 86_400, secs % 86_400 / 3600, secs % 3600 / 60);
    match (d, h, m) {
        (0, 0, 0) => "resets now".to_string(),
        (0, 0, m) => format!("resets in {m}m"),
        (0, h, 0) => format!("resets in {h}h"),
        (0, h, m) => format!("resets in {h}h {m}m"),
        (d, 0, _) => format!("resets in {d}d"),
        (d, h, _) => format!("resets in {d}d {h}h"),
    }
}

pub fn usage(list: &[UsageSnapshot], json: bool) {
    if json {
        return emit_json(&list);
    }
    if list.is_empty() {
        println!("no usage data yet");
    }
    for s in list {
        let provider = s.provider.label().to_lowercase();
        if !s.available {
            println!("{provider:<8} unavailable · {}", s.reason.as_deref().unwrap_or("no reason given"));
            continue;
        }
        let width = s.buckets.iter().map(|b| b.label.len()).max().unwrap_or(0);
        for (i, b) in s.buckets.iter().enumerate() {
            let name = if i == 0 { provider.as_str() } else { "" };
            let percent = b.fraction_used.map(|f| format!("{:>3}%", (f * 100.0).round() as u64)).unwrap_or_else(|| "  ? ".to_string());
            let reset = b.resets_at_ms.map(resets_in).unwrap_or_default();
            let detail = b.detail.as_deref().map(|d| format!("  {d}")).unwrap_or_default();
            println!("{name:<8} {:<width$}   {percent}   {reset}{detail}", b.label);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn set(from_repo: bool, actions: Vec<&str>, error: Option<&str>) -> ActionSet {
        ActionSet {
            worktree_id: "w1".into(),
            actions: actions
                .iter()
                .map(|id| ActionDef {
                    id: (*id).into(),
                    label: (*id).into(),
                    command: "true".into(),
                    mode: ActionMode::Pane,
                    show: ActionShow::Menu,
                    shortcut: None,
                })
                .collect(),
            error: error.map(String::from),
            from_repo,
            adopted: None,
        }
    }

    #[test]
    fn the_list_names_the_file_that_the_set_came_from() {
        assert_eq!(action_lines(&set(true, vec!["serve"], None)).last().unwrap(), "from the repository .tomo.toml");
        assert_eq!(action_lines(&set(false, vec!["serve"], None)).last().unwrap(), "from the worktree .tomo.toml");
    }

    #[test]
    fn an_empty_set_names_no_file_and_a_bad_set_keeps_its_warning() {
        assert_eq!(action_lines(&set(true, vec![], None)), vec!["no actions; add [[actions]] to .tomo.toml in the worktree"]);
        assert_eq!(action_lines(&set(true, vec![], Some("/r/.tomo.toml: bad"))), vec!["warning: /r/.tomo.toml: bad"]);
    }

    #[test]
    fn the_json_result_is_the_whole_set() {
        let v = serde_json::to_value(set(true, vec!["serve"], Some("/r/.tomo.toml: bad"))).unwrap();
        assert_eq!(v["from_repo"], true);
        assert_eq!(v["error"], "/r/.tomo.toml: bad");
        assert_eq!(v["worktree_id"], "w1");
        assert_eq!(v["actions"][0]["id"], "serve");
    }
}
