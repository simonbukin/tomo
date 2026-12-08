//! Space names: after an agent ends a turn, one Haiku call names its space and picks its icon. A name or an icon that
//! the person set stays theirs. It owns the `autoname` table. See docs/autoname.md.

mod model;

use crate::daemon::{Daemon, Inner};
use crate::store::Store;
use model::{Context, Free, Named, Record};
use rusqlite::params;
use std::collections::HashMap;
use std::process::Stdio;
use std::sync::Arc;
use std::time::Duration;
use tokio::io::AsyncWriteExt;
use tomo_proto::*;

const SCHEMA: &str = "CREATE TABLE IF NOT EXISTS autoname (
  worktree_id TEXT PRIMARY KEY,
  name TEXT,
  icon TEXT,
  at_ms INTEGER NOT NULL
);";

const ASK_TIMEOUT: Duration = Duration::from_secs(90);

#[derive(Default)]
pub struct Asking {
    pub(super) busy: bool,
}

pub fn migrate(store: &Store) -> anyhow::Result<()> {
    let first = !store.conn().query_row("SELECT EXISTS (SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'autoname')", [], |r| r.get::<_, bool>(0))?;
    store.conn().execute_batch(SCHEMA)?;
    if first {
        let spaces: Vec<_> = store.meta_all()?.into_iter().map(|m| (m.id, m.metadata.display_name, m.metadata.icon)).collect();
        for (id, record) in model::adopted(&spaces) {
            save(store, &id, &record)?;
        }
    }
    Ok(())
}

pub fn rebind(store: &Store, old: &str, new: &str) -> anyhow::Result<()> {
    store.conn().execute("UPDATE autoname SET worktree_id = ?2 WHERE worktree_id = ?1", params![old, new])?;
    Ok(())
}

fn records(store: &Store) -> anyhow::Result<HashMap<Id, Record>> {
    let mut st = store.conn().prepare("SELECT worktree_id, name, icon, at_ms FROM autoname")?;
    let rows = st.query_map([], |r| Ok((r.get::<_, String>(0)?, Record { name: r.get(1)?, icon: r.get(2)?, at_ms: r.get::<_, i64>(3)? as u64 })))?;
    Ok(rows.filter_map(Result::ok).collect())
}

fn save(store: &Store, worktree_id: &str, r: &Record) -> anyhow::Result<()> {
    store.conn().execute(
        "INSERT OR REPLACE INTO autoname (worktree_id, name, icon, at_ms) VALUES (?1, ?2, ?3, ?4)",
        params![worktree_id, r.name, r.icon, r.at_ms as i64],
    )?;
    Ok(())
}

fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

struct Job {
    worktree_id: Id,
    prompt: String,
}

pub fn poll(daemon: &Arc<Daemon>) {
    let Some(job) = pick(&mut daemon.lock(), now_ms()) else { return };
    let d = daemon.clone();
    daemon.rt.spawn(async move {
        let answer = ask(&job.prompt).await;
        remember(&mut d.lock(), &job.worktree_id, answer, now_ms());
    });
}

fn pick(inner: &mut Inner, now: u64) -> Option<Job> {
    if super::state(inner).autoname.busy {
        return None;
    }
    let records = records(&inner.store).map_err(|e| tracing::warn!("autoname: read: {e}")).ok()?;
    let mut agents: Vec<&AgentPresence> = inner.agents.values().collect();
    agents.sort_by_key(|a| std::cmp::Reverse(a.updated_at_ms));
    let agent = agents.into_iter().find(|a| {
        let record = records.get(&a.worktree_id);
        let space = inner.worktrees.get(&a.worktree_id);
        space.is_some_and(|w| w.exists && w.archived_at_ms.is_none() && freedom(w, record).any()) && model::due(now, a.state, a.updated_at_ms, record)
    })?;
    let context = context(inner, agent, records.get(&agent.worktree_id))?;
    let job = Job { worktree_id: agent.worktree_id.clone(), prompt: model::prompt(&context) };
    super::state_mut(inner).autoname.busy = true;
    Daemon::emit(inner, Event::WorktreeNaming { worktree_id: job.worktree_id.clone(), naming: true });
    Some(job)
}

fn freedom(w: &crate::daemon::WorktreeState, record: Option<&Record>) -> Free {
    model::free(w.metadata.display_name.as_deref(), w.metadata.icon.as_deref(), record)
}

fn context(inner: &Inner, agent: &AgentPresence, record: Option<&Record>) -> Option<Context> {
    let w = inner.worktrees.get(&agent.worktree_id)?;
    let name = Daemon::worktree_views(inner).into_iter().find(|v| v.id == agent.worktree_id).map(|v| v.name)?;
    let pane = inner.panes.get(&agent.pane_id)?;
    Some(Context {
        name_is_ours: w.metadata.display_name.is_some() && record.and_then(|r| r.name.as_deref()) == w.metadata.display_name.as_deref(),
        name,
        icon: w.metadata.icon.clone(),
        folder: w.path.file_name().map(|f| f.to_string_lossy().into_owned()).unwrap_or_default(),
        branch: w.branch.clone(),
        agent: format!("{:?}", agent.kind).to_lowercase(),
        title: pane.process_title.clone(),
        screen: pane.screen.as_ref().map(|s| s.rows()).unwrap_or_default(),
    })
}

async fn ask(prompt: &str) -> Result<Named, String> {
    let schema = model::schema();
    let args = [
        "-p", "--model", "haiku", "--safe-mode", "--no-session-persistence", "--tools", "", "--output-format", "json",
        "--json-schema", &schema, "--system-prompt", model::SYSTEM_PROMPT,
    ];
    let mut child = tokio::process::Command::new("claude")
        .args(args)
        .current_dir(std::env::temp_dir())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .spawn()
        .map_err(|e| format!("start claude: {e}"))?;
    let mut stdin = child.stdin.take().ok_or("claude has no stdin")?;
    stdin.write_all(prompt.as_bytes()).await.map_err(|e| format!("write to claude: {e}"))?;
    drop(stdin);
    let out = tokio::time::timeout(ASK_TIMEOUT, child.wait_with_output()).await.map_err(|_| "claude did not answer in time".to_string())?.map_err(|e| e.to_string())?;
    if !out.status.success() {
        return Err(format!("claude exited with {}", out.status));
    }
    model::parse(&String::from_utf8_lossy(&out.stdout)).ok_or_else(|| "the reply held no name".to_string())
}

fn remember(inner: &mut Inner, worktree_id: &str, answer: Result<Named, String>, now: u64) {
    super::state_mut(inner).autoname.busy = false;
    settle(inner, worktree_id, answer, now);
    Daemon::emit(inner, Event::WorktreeNaming { worktree_id: worktree_id.to_string(), naming: false });
}

/// Checks again under the lock, because the person can rename the space while Haiku answers.
fn settle(inner: &mut Inner, worktree_id: &str, answer: Result<Named, String>, now: u64) {
    let Some(w) = inner.worktrees.get(worktree_id) else { return };
    let record = records(&inner.store).ok().and_then(|mut all| all.remove(worktree_id));
    let free = freedom(w, record.as_ref());
    let kept = record.unwrap_or_default();
    let next = match &answer {
        Ok(named) => Record {
            name: if free.name { Some(named.name.clone()) } else { kept.name },
            icon: if free.icon { model::icon_after(w.metadata.display_name.as_deref(), w.metadata.icon.as_deref(), named) } else { kept.icon },
            at_ms: now,
        },
        Err(e) => {
            tracing::warn!("autoname: {worktree_id}: {e}");
            Record { at_ms: now, ..kept }
        }
    };
    if let Ok(named) = answer {
        let mut metadata = w.metadata.clone();
        if free.name {
            metadata.display_name = Some(named.name);
        }
        if free.icon {
            metadata.icon = next.icon.clone();
        }
        if metadata != w.metadata {
            if let Err(e) = Daemon::write_metadata(inner, worktree_id, metadata) {
                tracing::warn!("autoname: {worktree_id}: {}", e.message);
            }
        }
    }
    if let Err(e) = save(&inner.store, worktree_id, &next) {
        tracing::warn!("autoname: save {worktree_id}: {e}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_daemon(name: &str) -> (Arc<Daemon>, std::path::PathBuf) {
        let dir = std::path::PathBuf::from(format!("/tmp/tomo-autoname-test-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("data")).unwrap();
        let daemon = Daemon::new(crate::config::Paths::new(dir.join("data")), crate::daemon::tests::no_seams(), Box::new(super::super::State::default())).unwrap();
        daemon.lock().config.shell = "/bin/sh".into();
        migrate(&daemon.lock().store).unwrap();
        (daemon, dir)
    }

    async fn loose_space(daemon: &Arc<Daemon>, dir: &std::path::Path) -> Id {
        let folder = dir.join("notes");
        std::fs::create_dir_all(&folder).unwrap();
        let created: Worktree = serde_json::from_value(daemon.handle(0, Call::SpaceCreate { name: None, folder: Some(folder) }).await.unwrap()).unwrap();
        created.id
    }

    fn named(name: &str, icon: Option<&str>) -> Result<Named, String> {
        Ok(Named { name: name.into(), icon: icon.map(str::to_string) })
    }

    fn metadata(daemon: &Daemon, id: &str) -> WorktreeMetadata {
        daemon.lock().worktrees[id].metadata.clone()
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn an_answer_names_a_free_space_and_a_name_the_person_set_stays() {
        let (daemon, dir) = test_daemon("answer");
        let id = loose_space(&daemon, &dir).await;
        remember(&mut daemon.lock(), &id, named("pricing page", Some("globe")), 1_000);
        let m = metadata(&daemon, &id);
        assert_eq!((m.display_name.as_deref(), m.icon.as_deref()), (Some("pricing page"), Some("globe")));

        remember(&mut daemon.lock(), &id, named("checkout flow", Some("shopping-cart")), 2_000);
        assert_eq!(metadata(&daemon, &id).display_name.as_deref(), Some("checkout flow"), "a name that this addon wrote moves on");

        let patch = MetadataPatch { display_name: Some(Some("mine".into())), ..MetadataPatch::default() };
        daemon.handle(0, Call::MetadataSet { worktree_id: id.clone(), patch }).await.unwrap();
        remember(&mut daemon.lock(), &id, named("something else", Some("bug")), 3_000);
        let m = metadata(&daemon, &id);
        assert_eq!((m.display_name.as_deref(), m.icon.as_deref()), (Some("mine"), Some("bug")), "the icon is still free");
        daemon.shutdown();
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_failed_ask_changes_nothing_but_waits_the_gap() {
        let (daemon, dir) = test_daemon("failed");
        let id = loose_space(&daemon, &dir).await;
        super::super::state_mut(&mut daemon.lock()).autoname.busy = true;
        remember(&mut daemon.lock(), &id, Err("claude exited with 1".into()), 5_000);
        assert_eq!(metadata(&daemon, &id).display_name, None);
        assert!(!super::super::state(&daemon.lock()).autoname.busy, "the next space can ask");
        assert_eq!(records(&daemon.lock().store).unwrap()[&id], Record { name: None, icon: None, at_ms: 5_000 });
        daemon.shutdown();
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn the_app_hears_that_naming_ended_after_the_new_name() {
        let (daemon, dir) = test_daemon("events");
        let id = loose_space(&daemon, &dir).await;
        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
        let mut app = crate::daemon::Client::new(tx);
        app.subscribed = true;
        daemon.lock().clients.insert(7, app);
        remember(&mut daemon.lock(), &id, named("pricing page", Some("globe")), 1_000);
        let events: Vec<String> = std::iter::from_fn(|| rx.try_recv().ok())
            .filter_map(crate::daemon::Out::into_line)
            .filter_map(|text| match serde_json::from_str::<Frame>(&text) {
                Ok(Frame::Event { event: Event::MetadataChanged { .. }, .. }) => Some("metadata".to_string()),
                Ok(Frame::Event { event: Event::WorktreeNaming { worktree_id, naming }, .. }) => Some(format!("naming {} {naming}", worktree_id == id)),
                _ => None,
            })
            .collect();
        assert_eq!(events, ["metadata", "naming true false"]);
        daemon.shutdown();
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_space_without_an_agent_is_never_picked() {
        let (daemon, dir) = test_daemon("idle");
        loose_space(&daemon, &dir).await;
        assert!(pick(&mut daemon.lock(), now_ms()).is_none());
        assert!(!super::super::state(&daemon.lock()).autoname.busy);
        daemon.shutdown();
        let _ = std::fs::remove_dir_all(&dir);
    }
}
