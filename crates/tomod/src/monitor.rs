use crate::daemon::{Daemon, Inner};
use crate::procs::{self, Root};
use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;
use tomo_proto::*;

pub(crate) const BUSY_CPU_PERCENT: f32 = 3.0;
const BUSY_SAMPLES: u32 = 2;
const QUIET_MS: u64 = 10_000;

/// The CPU fallback of one agent pane: busy samples in a row, and the time of the last busy sample.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Busy {
    streak: u32,
    last_busy_ms: u64,
}

/// The state that the CPU fallback reports: working after `BUSY_SAMPLES` busy samples in a row, idle after
/// `QUIET_MS` below the threshold, and nothing in between. `merge` applies it only to an agent with no hook state.
fn fallback(prev: Busy, busy: bool, now: u64) -> (Busy, Option<AgentState>) {
    match busy {
        true => {
            let next = Busy { streak: prev.streak + 1, last_busy_ms: now };
            (next, (next.streak >= BUSY_SAMPLES).then_some(AgentState::Working))
        }
        false => {
            let next = Busy { streak: 0, ..prev };
            (next, (now.saturating_sub(prev.last_busy_ms) >= QUIET_MS).then_some(AgentState::Idle))
        }
    }
}

/// The state of an agent whose process is gone. An agent that ended as asked (its provider reported the end,
/// or Tomo stopped it) has no mark. One that vanished without an end event is dead, but only when an end event
/// was due: its provider reports ends and this agent sent hook events. With no hooks there is nothing to miss.
fn after_exit(state: AgentState, end_event_due: bool, stop_intent: bool) -> Option<AgentState> {
    match state {
        AgentState::Exited | AgentState::Dead => None,
        _ if stop_intent || !end_event_due => Some(AgentState::Exited),
        _ => Some(AgentState::Dead),
    }
}

pub fn classify_all(inner: &Inner) -> Vec<ProcessInfo> {
    let roots: Vec<Root> = inner
        .panes
        .values()
        .filter(|p| p.exit_code.is_none())
        .filter_map(|p| p.pty.as_ref().map(|pty| Root { pid: pty.pid, pane_id: p.row.id.clone(), worktree_id: p.row.worktree_id.clone() }))
        .collect();
    let paths: Vec<(Id, std::path::PathBuf)> =
        inner.worktrees.values().filter(|w| w.exists && !crate::spaces::is_loose(&w.repo_id)).map(|w| (w.id.clone(), w.path.clone())).collect();
    procs::classify(&inner.proc_rows, &roots, &paths)
}

const FULL_CWD_REFRESH_MS: u64 = 20_000;

/// Reads the process table again now, outside the tick: for a caller that cannot wait for the next poll.
pub fn refresh_rows(inner: &mut Inner) {
    let roots: Vec<u32> = inner.panes.values().filter(|p| p.exit_code.is_none()).filter_map(|p| p.pty.as_ref().map(|x| x.pid)).collect();
    inner.proc_rows = inner.procs.refresh(&roots, false);
    inner.proc_rows_at_ms = now_ms();
}

pub fn poll_once(daemon: &Arc<Daemon>, inner: &mut Inner, force_full: bool) {
    let roots: Vec<u32> = inner.panes.values().filter(|p| p.exit_code.is_none()).filter_map(|p| p.pty.as_ref().map(|x| x.pid)).collect();
    let full = force_full || now_ms().saturating_sub(inner.last_full_poll_ms) >= FULL_CWD_REFRESH_MS;
    if full {
        inner.last_full_poll_ms = now_ms();
    }
    inner.proc_rows = inner.procs.refresh(&roots, full);
    inner.proc_rows_at_ms = now_ms();
    let by_pid: HashMap<u32, usize> = inner.proc_rows.iter().enumerate().map(|(i, r)| (r.pid, i)).collect();
    let index = procs::children_index(&inner.proc_rows);
    let now = now_ms();

    let pane_ids: Vec<Id> = inner.panes.keys().cloned().collect();
    for pane_id in pane_ids {
        let Some(root_pid) = inner.panes.get(&pane_id).filter(|p| p.exit_code.is_none()).and_then(|p| p.pty.as_ref()).map(|p| p.pid) else { continue };
        let Some(&root_idx) = by_pid.get(&root_pid) else { continue };
        let cwd = inner.proc_rows[root_idx].cwd.clone();
        let newest =
            index.get(&root_pid).and_then(|kids| kids.iter().filter_map(|k| by_pid.get(k)).map(|&i| &inner.proc_rows[i]).max_by_key(|r| r.start_time_s));
        let title = newest.map(|r| r.name.clone());
        let cmd = newest.map(|r| r.cmd.chars().take(200).collect::<String>());
        let mut changed = false;
        {
            let pane = inner.panes.get_mut(&pane_id).unwrap();
            if let Some(cwd) = cwd.filter(|c| c != &pane.row.cwd) {
                pane.row.cwd = cwd;
                let row = pane.row.clone();
                let _ = inner.store.pane_upsert(&row);
                changed = true;
            }
            if pane.process_title != title {
                pane.process_title = title;
                changed = true;
            }
            if pane.process_cmd != cmd {
                pane.process_cmd = cmd;
                changed = true;
            }
        }
        if changed {
            if let Some(view) = Daemon::pane_view(inner, &pane_id) {
                Daemon::emit(inner, Event::PaneChanged { pane: view });
            }
        }

        let shell_runs_nothing = index.get(&root_pid).is_none_or(|kids| kids.is_empty()) && procs::is_shell(&procs::program_name(&inner.proc_rows[root_idx]));
        if shell_runs_nothing {
            Daemon::disarm_left_modes(inner, &pane_id);
        }

        if inner.agents.get(&pane_id).is_some_and(|a| a.sleep == Some(Sleep::Asleep)) {
            continue;
        }
        let descendants = procs::descendants(&inner.proc_rows, root_pid);
        let agent_proc = descendants
            .iter()
            .filter_map(|pid| by_pid.get(pid))
            .map(|&i| &inner.proc_rows[i])
            .find_map(|r| crate::providers::detect(&r.name, &r.cmd).map(|k| (k, r.pid, r.cmd.as_str())));
        match agent_proc {
            Some((kind, pid, cmd)) => {
                let known_session = inner.agents.get(&pane_id).is_some_and(|a| a.session_ref.is_some() && a.pid.is_none_or(|p| p == pid));
                let session_ref = (!known_session).then(|| crate::providers::argv_session(kind, cmd)).flatten();
                let subtree_cpu: f32 = std::iter::once(pid)
                    .chain(procs::descendants(&inner.proc_rows, pid))
                    .filter_map(|p| by_pid.get(&p))
                    .map(|&i| inner.proc_rows[i].cpu_percent)
                    .sum();
                let prev = inner.busy.get(&pane_id).copied().unwrap_or_default();
                let (busy, state) = fallback(prev, subtree_cpu > BUSY_CPU_PERCENT, now);
                inner.busy.insert(pane_id.clone(), busy);
                let report = AgentReport { pane_id: pane_id.clone(), kind, state, session_ref, authority: Authority::Heuristic, at_ms: now };
                Daemon::apply_report(inner, &report, Some(pid), None, None);
            }
            None => {
                inner.busy.remove(&pane_id);
                let stop_intent = inner.panes.get(&pane_id).is_some_and(|p| p.stop_intent);
                let ended = inner
                    .agents
                    .get(&pane_id)
                    .filter(|a| a.pid.is_some())
                    .and_then(|a| {
                        let end_event_due = crate::providers::provider(a.kind).reports_end && a.authority == Authority::Lifecycle;
                        after_exit(a.state, end_event_due, stop_intent).map(|state| (a.kind, state))
                    });
                if let Some((kind, state)) = ended {
                    let report = AgentReport { pane_id: pane_id.clone(), kind, state: Some(state), session_ref: None, authority: Authority::Lifecycle, at_ms: now };
                    Daemon::apply_report(inner, &report, None, None, None);
                }
            }
        }
    }

    Daemon::emit_plain_names(inner);

    let expired: Vec<AgentPresence> = inner
        .agents
        .values()
        .filter_map(|a| {
            let kept = crate::subagents::expire(&a.subagents, a.state, now_ms());
            (kept.len() != a.subagents.len()).then(|| AgentPresence { subagents: kept, ..a.clone() })
        })
        .collect();
    for agent in expired {
        inner.agents.insert(agent.pane_id.clone(), agent.clone());
        Daemon::emit(inner, Event::AgentChanged { agent });
    }

    crate::sleep::tick(daemon, inner, now_ms());

    let resources = procs::worktrees_by_weight(&classify_all(inner));
    let changed = resources.len() != inner.resources.len()
        || resources.iter().zip(&inner.resources).any(|(a, b)| {
            a.worktree_id != b.worktree_id
                || a.rss_bytes.abs_diff(b.rss_bytes) > 8 * 1024 * 1024
                || (a.cpu_percent - b.cpu_percent).abs() > 2.0
                || a.process_count != b.process_count
        });
    inner.resources = resources;
    if changed {
        let snapshot = inner.resources.clone();
        Daemon::emit(inner, Event::Resources { worktrees: snapshot });
    }
}

/// One monitor tick: the process poll under the lock, then the `process_polled`
/// seams with the lock released, then the queued hooks. Blocking; call it from a
/// blocking task.
pub fn poll_and_scan(daemon: &Arc<Daemon>, force_full: bool) {
    {
        let mut inner = daemon.lock();
        poll_once(daemon, &mut inner, force_full);
    }
    for polled in &daemon.seams.process_polled {
        polled(daemon);
    }
    daemon.flush_hooks();
}

/// A window shows again after a slow stretch: poll and send the system stats now, not at the next slow tick.
pub fn catch_up(daemon: Arc<Daemon>) {
    tokio::spawn(async move {
        let d = daemon.clone();
        let _ = tokio::task::spawn_blocking(move || poll_and_scan(&d, false)).await;
        crate::system::push(&daemon).await;
    });
}

pub async fn run(daemon: Arc<Daemon>) {
    loop {
        let watched = daemon.lock().watched();
        tokio::time::sleep(if watched { Duration::from_secs(2) } else { Duration::from_secs(15) }).await;
        let d = daemon.clone();
        let _ = tokio::task::spawn_blocking(move || poll_and_scan(&d, false)).await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_fallback_needs_two_busy_samples_and_ten_quiet_seconds() {
        let (one, s1) = fallback(Busy::default(), true, 1_000);
        assert_eq!(s1, None, "one busy sample is a blip");
        let (two, s2) = fallback(one, true, 3_000);
        assert_eq!(s2, Some(AgentState::Working));
        let (quiet, s3) = fallback(two, false, 5_000);
        assert_eq!(s3, None, "two seconds of quiet is not idle yet");
        let (_, s4) = fallback(quiet, false, 3_000 + QUIET_MS);
        assert_eq!(s4, Some(AgentState::Idle));
        let (_, blip) = fallback(quiet, true, 6_000);
        assert_eq!(blip, None, "a quiet sample resets the streak");
    }

    #[test]
    fn an_agent_that_vanished_is_dead_only_without_a_reported_or_asked_end() {
        assert_eq!(after_exit(AgentState::Idle, true, false), Some(AgentState::Dead), "a crash: no session end, no stop");
        assert_eq!(after_exit(AgentState::Working, true, true), Some(AgentState::Exited), "Tomo stopped it");
        assert_eq!(after_exit(AgentState::Idle, false, false), Some(AgentState::Exited), "no end event was due: a provider without one, or an agent with no hooks");
        assert_eq!(after_exit(AgentState::Exited, true, false), None, "a reported end stays an end");
        assert_eq!(after_exit(AgentState::Dead, true, false), None);
    }
}
