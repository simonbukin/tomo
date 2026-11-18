use itertools::Itertools;
use std::collections::{HashMap, HashSet, VecDeque};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};
use sysinfo::{ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind};
use tomo_proto::{Id, Ownership, ProcessInfo, WorktreeResources};

#[derive(Debug, Clone)]
pub struct ProcRow {
    pub pid: u32,
    pub ppid: Option<u32>,
    pub name: String,
    /// Refreshed on every poll for pane shells only; `name` is fixed at first sight,
    /// so a shell that exec'd its command keeps the shell's name.
    pub exe: Option<PathBuf>,
    pub cmd: String,
    pub cwd: Option<PathBuf>,
    pub cpu_percent: f32,
    pub rss_bytes: u64,
    pub start_time_s: u64,
    /// The package script that started the process: `npm_lifecycle_event`, which pnpm, npm, yarn, and bun set.
    pub script: Option<String>,
    /// The package of that script: `npm_package_name`.
    pub package: Option<String>,
}

pub struct Root {
    pub pid: u32,
    pub pane_id: Id,
    pub worktree_id: Id,
}

pub struct ProcMonitor {
    sys: System,
    machine_at: Option<Instant>,
}

pub struct Machine {
    pub cpu_percent: f32,
    pub memory_used_bytes: u64,
    pub memory_total_bytes: u64,
    pub own_rss_bytes: u64,
}

impl ProcMonitor {
    pub fn new() -> Self {
        ProcMonitor { sys: System::new(), machine_at: None }
    }

    /// CPU usage is the average since the previous call, so a caller that
    /// needs a current value checks `machine_age` first.
    pub fn machine(&mut self) -> Machine {
        self.sys.refresh_cpu_usage();
        self.sys.refresh_memory();
        let me = sysinfo::Pid::from_u32(std::process::id());
        self.sys.refresh_processes_specifics(ProcessesToUpdate::Some(&[me]), false, ProcessRefreshKind::nothing().with_memory());
        self.machine_at = Some(Instant::now());
        Machine {
            cpu_percent: self.sys.global_cpu_usage().clamp(0.0, 100.0),
            memory_used_bytes: self.sys.used_memory(),
            memory_total_bytes: self.sys.total_memory(),
            own_rss_bytes: self.sys.process(me).map_or(0, |p| p.memory()),
        }
    }

    pub fn machine_age(&self) -> Option<Duration> {
        self.machine_at.map(|t| t.elapsed())
    }

    /// Command lines are fetched once per process. Working directories are
    /// fetched once and re-read on every poll only for the pane shells (`roots`);
    /// `full` re-reads every cwd so strangers that enter or leave a worktree
    /// are noticed. Callers pass `full` on every tenth poll.
    pub fn refresh(&mut self, roots: &[u32], full: bool) -> Vec<ProcRow> {
        let cheap = ProcessRefreshKind::nothing()
            .with_cpu()
            .with_memory()
            .with_cwd(if full { UpdateKind::Always } else { UpdateKind::OnlyIfNotSet })
            .with_cmd(UpdateKind::OnlyIfNotSet)
            .with_environ(UpdateKind::OnlyIfNotSet);
        self.sys.refresh_processes_specifics(ProcessesToUpdate::All, true, cheap);
        if !roots.is_empty() {
            let pids: Vec<sysinfo::Pid> = roots.iter().map(|p| sysinfo::Pid::from_u32(*p)).collect();
            self.sys.refresh_processes_specifics(
                ProcessesToUpdate::Some(&pids),
                false,
                ProcessRefreshKind::nothing().with_cwd(UpdateKind::Always).with_exe(UpdateKind::Always),
            );
        }
        self.sys
            .processes()
            .values()
            .map(|p| ProcRow {
                pid: p.pid().as_u32(),
                ppid: p.parent().map(|x| x.as_u32()),
                name: p.name().to_string_lossy().into_owned(),
                exe: p.exe().map(Path::to_path_buf),
                cmd: p.cmd().iter().map(|c| c.to_string_lossy()).collect::<Vec<_>>().join(" "),
                cwd: p.cwd().map(Path::to_path_buf),
                cpu_percent: p.cpu_usage(),
                rss_bytes: p.memory(),
                start_time_s: p.start_time(),
                script: env_var(p, "npm_lifecycle_event"),
                package: env_var(p, "npm_package_name"),
            })
            .collect()
    }
}

fn env_var(p: &sysinfo::Process, name: &str) -> Option<String> {
    let prefix = format!("{name}=");
    p.environ().iter().find_map(|e| e.to_str()?.strip_prefix(&prefix).filter(|v| !v.is_empty()).map(str::to_string))
}

const SHELLS: [&str; 6] = ["zsh", "bash", "sh", "fish", "dash", "login"];

pub fn is_shell(name: &str) -> bool {
    let base = name.trim_start_matches('-').rsplit('/').next().unwrap_or(name);
    SHELLS.contains(&base)
}

/// The program a process runs now: the exe basename when refreshed, else the first-seen name.
pub fn program_name(row: &ProcRow) -> String {
    row.exe.as_deref().and_then(Path::file_name).map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| row.name.clone())
}

pub fn children_index(rows: &[ProcRow]) -> HashMap<u32, Vec<u32>> {
    rows.iter().filter_map(|r| r.ppid.map(|pp| (pp, r.pid))).into_group_map()
}

pub fn descendants(rows: &[ProcRow], root: u32) -> Vec<u32> {
    let index = children_index(rows);
    let mut out = Vec::new();
    let mut queue = VecDeque::from([root]);
    let mut seen = HashSet::new();
    while let Some(pid) = queue.pop_front() {
        if !seen.insert(pid) {
            continue;
        }
        if pid != root {
            out.push(pid);
        }
        if let Some(kids) = index.get(&pid) {
            queue.extend(kids.iter().copied());
        }
    }
    out
}

/// Owned: descends from a pane root. Observed: cwd lies inside a known worktree.
pub fn classify(rows: &[ProcRow], roots: &[Root], worktree_paths: &[(Id, PathBuf)]) -> Vec<ProcessInfo> {
    let index = children_index(rows);
    let mut owned: HashMap<u32, (Id, Id, u32)> = HashMap::new();
    for root in roots {
        let mut queue = VecDeque::from([(root.pid, 0u32)]);
        while let Some((pid, depth)) = queue.pop_front() {
            if owned.contains_key(&pid) {
                continue;
            }
            owned.insert(pid, (root.pane_id.clone(), root.worktree_id.clone(), depth));
            if let Some(kids) = index.get(&pid) {
                queue.extend(kids.iter().map(|k| (*k, depth + 1)));
            }
        }
    }
    let mut sorted_paths: Vec<&(Id, PathBuf)> = worktree_paths.iter().collect();
    sorted_paths.sort_by_key(|(_, p)| std::cmp::Reverse(p.as_os_str().len()));
    let observe = |cwd: &Path| sorted_paths.iter().find(|(_, p)| cwd.starts_with(p)).map(|(id, _)| id.clone());

    let mut out: Vec<ProcessInfo> = Vec::new();
    for row in rows {
        let (worktree_id, pane_id, ownership, depth) = match owned.get(&row.pid) {
            Some((pane, wt, depth)) => (Some(wt.clone()), Some(pane.clone()), Ownership::Owned, *depth),
            None => match row.cwd.as_deref().and_then(observe) {
                Some(wt) if row.pid != std::process::id() => (Some(wt), None, Ownership::Observed, 0),
                _ => continue,
            },
        };
        out.push(ProcessInfo {
            pid: row.pid,
            ppid: row.ppid,
            name: row.name.clone(),
            cmd: row.cmd.clone(),
            cwd: row.cwd.clone(),
            cpu_percent: row.cpu_percent,
            rss_bytes: row.rss_bytes,
            start_time_s: row.start_time_s,
            worktree_id,
            pane_id,
            ownership,
            depth,
        });
    }
    out.sort_by_key(|a| (a.ownership as u8, a.depth, a.pid));
    out
}

pub fn worktrees_by_weight(infos: &[ProcessInfo]) -> Vec<WorktreeResources> {
    infos
        .iter()
        .filter_map(|info| info.worktree_id.clone().map(|wt| (wt, info)))
        .into_group_map()
        .into_iter()
        .map(|(worktree_id, group)| WorktreeResources {
            worktree_id,
            cpu_percent: group.iter().map(|i| i.cpu_percent).sum(),
            rss_bytes: group.iter().map(|i| i.rss_bytes).sum(),
            process_count: group.len() as u32,
        })
        .sorted_by(|a, b| b.rss_bytes.cmp(&a.rss_bytes).then_with(|| a.worktree_id.cmp(&b.worktree_id)))
        .collect()
}

pub fn kill_tree(rows: &[ProcRow], root: u32) {
    terminate([descendants(rows, root), vec![root]].concat(), KILL_GRACE);
}

pub fn kill_descendants(rows: &[ProcRow], root: u32) {
    terminate(descendants(rows, root), KILL_GRACE);
}

/// SIGKILL with no grace, for a caller that removes the folder the processes work in right after.
pub fn kill_descendants_now(rows: &[ProcRow], root: u32) {
    descendants(rows, root).iter().for_each(|pid| unsafe {
        libc::kill(*pid as i32, libc::SIGKILL);
    });
}

/// Time to save and exit after SIGTERM, such as an agent that writes its session, before SIGKILL.
const KILL_GRACE: std::time::Duration = std::time::Duration::from_secs(2);

/// SIGTERM now, then SIGKILL after `grace` to each process that is still there. Returns at once.
fn terminate(pids: Vec<u32>, grace: std::time::Duration) {
    pids.iter().for_each(|pid| unsafe {
        libc::kill(*pid as i32, libc::SIGTERM);
    });
    std::thread::spawn(move || {
        std::thread::sleep(grace);
        pids.iter().filter(|pid| unsafe { libc::kill(**pid as i32, 0) } == 0).for_each(|pid| unsafe {
            libc::kill(*pid as i32, libc::SIGKILL);
        });
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn terminate_asks_first_and_kills_only_what_stays() {
        let polite = std::process::Command::new("/bin/sleep").arg("30").spawn().unwrap();
        let stubborn = std::process::Command::new("/bin/sh").args(["-c", "trap '' TERM; while :; do sleep 1; done"]).spawn().unwrap();
        std::thread::sleep(std::time::Duration::from_millis(200));
        let (mut polite, mut stubborn) = (polite, stubborn);
        terminate(vec![polite.id(), stubborn.id()], std::time::Duration::from_millis(600));
        let soon = std::time::Instant::now() + std::time::Duration::from_millis(400);
        let polite_status = loop {
            if let Some(status) = polite.try_wait().unwrap() {
                break status;
            }
            assert!(std::time::Instant::now() < soon, "SIGTERM ends a process that listens to it");
            std::thread::sleep(std::time::Duration::from_millis(20));
        };
        use std::os::unix::process::ExitStatusExt;
        assert_eq!(polite_status.signal(), Some(libc::SIGTERM));
        assert!(stubborn.try_wait().unwrap().is_none(), "one that ignores SIGTERM gets its grace");
        assert_eq!(stubborn.wait().unwrap().signal(), Some(libc::SIGKILL), "then SIGKILL");
    }

    fn row(pid: u32, ppid: u32, name: &str, cwd: &str, rss: u64) -> ProcRow {
        ProcRow {
            pid,
            ppid: Some(ppid),
            name: name.into(),
            exe: None,
            cmd: name.into(),
            cwd: Some(PathBuf::from(cwd)),
            cpu_percent: 1.0,
            rss_bytes: rss,
            start_time_s: 0,
            script: None,
            package: None,
        }
    }

    #[test]
    fn classifies_owned_descendants_and_observed_by_cwd() {
        let rows = vec![
            row(10, 1, "zsh", "/wt/a", 10),
            row(11, 10, "claude", "/wt/a", 100),
            row(12, 11, "node", "/wt/a", 50),
            row(13, 12, "chromium", "/tmp", 900),
            row(20, 1, "vim", "/wt/a/src", 5),
            row(30, 1, "cargo", "/elsewhere", 5),
        ];
        let roots = vec![Root { pid: 10, pane_id: "p1".into(), worktree_id: "wa".into() }];
        let paths = vec![("wa".to_string(), PathBuf::from("/wt/a"))];
        let infos = classify(&rows, &roots, &paths);
        let find = |pid| infos.iter().find(|i| i.pid == pid).unwrap();
        assert_eq!(find(13).ownership, Ownership::Owned);
        assert_eq!(find(13).depth, 3);
        assert_eq!(find(20).ownership, Ownership::Observed);
        assert!(infos.iter().all(|i| i.pid != 30));
        let agg = worktrees_by_weight(&infos);
        assert_eq!(agg[0].rss_bytes, 1065);
        assert_eq!(agg[0].process_count, 5);
    }

    fn row_at(pid: u32, ppid: u32, name: &str, cwd: Option<&str>, rss: u64) -> ProcRow {
        ProcRow {
            pid,
            ppid: Some(ppid),
            name: name.into(),
            exe: None,
            cmd: name.into(),
            cwd: cwd.map(PathBuf::from),
            cpu_percent: 0.5,
            rss_bytes: rss,
            start_time_s: 0,
            script: None,
            package: None,
        }
    }

    #[test]
    fn torture_deep_tree_and_reparented_child() {
        let rows = vec![
            row_at(10, 1, "zsh", Some("/wt/a"), 1),
            row_at(11, 10, "node", Some("/wt/a"), 10),
            row_at(12, 11, "playwright", Some("/wt/a"), 20),
            row_at(13, 12, "chromium", Some("/tmp"), 300),
            row_at(14, 12, "chromium", Some("/tmp"), 300),
            row_at(15, 1, "chromium-daemonized", Some("/wt/a"), 50),
            row_at(16, 1, "unrelated", Some("/wt/a/sub"), 5),
            row_at(17, 1, "elsewhere", Some("/other"), 5),
        ];
        let roots = vec![Root { pid: 10, pane_id: "p".into(), worktree_id: "wa".into() }];
        let paths = vec![("wa".to_string(), PathBuf::from("/wt/a"))];
        let infos = classify(&rows, &roots, &paths);
        let by = |pid: u32| infos.iter().find(|i| i.pid == pid);
        assert_eq!(by(14).unwrap().depth, 3);
        assert_eq!(by(14).unwrap().ownership, Ownership::Owned);
        assert_eq!(by(15).unwrap().ownership, Ownership::Observed, "reparented child is never owned");
        assert_eq!(by(16).unwrap().ownership, Ownership::Observed);
        assert!(by(17).is_none());
        let ids: Vec<u32> = infos.iter().map(|i| i.pid).collect();
        let unique: std::collections::HashSet<u32> = ids.iter().copied().collect();
        assert_eq!(ids.len(), unique.len(), "no pid twice");
        let agg = worktrees_by_weight(&infos);
        assert_eq!(agg[0].rss_bytes, 1 + 10 + 20 + 300 + 300 + 50 + 5);
        assert_eq!(agg[0].process_count, 7);
    }

    #[test]
    fn torture_cwd_moves_change_only_observed_status() {
        let paths = vec![("wa".to_string(), PathBuf::from("/wt/a"))];
        let inside = vec![row_at(20, 1, "stranger", Some("/wt/a"), 1)];
        assert_eq!(classify(&inside, &[], &paths)[0].ownership, Ownership::Observed);
        let outside = vec![row_at(20, 1, "stranger", Some("/"), 1)];
        assert!(classify(&outside, &[], &paths).is_empty(), "leaving the worktree drops the observation");
        let roots = vec![Root { pid: 30, pane_id: "p".into(), worktree_id: "wa".into() }];
        let owned_elsewhere = vec![row_at(30, 1, "zsh", Some("/wt/a"), 1), row_at(31, 30, "child", Some("/"), 1)];
        let infos = classify(&owned_elsewhere, &roots, &paths);
        assert_eq!(infos.iter().find(|i| i.pid == 31).unwrap().ownership, Ownership::Owned, "owned stays owned when it cds away");
        assert!(descendants(&owned_elsewhere, 30).contains(&31));
    }
}
