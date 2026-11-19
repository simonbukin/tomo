//! What each agent provider needs that the others do not.
//!
//! Core owns `AgentKind`, presence, state, session identity, and the generic
//! spawn and resume calls. A provider module owns the rest: the command flags,
//! the hook table, process detection, the environment markers, the files Tomo
//! writes for it, the install, the health check, and the session store.
//!
//! One `Provider` value for each module, one `match` in `provider`. A new
//! provider is a new module, one `PROVIDER` value, and one arm.

pub mod claude;
pub mod codex;
pub mod opencode;
pub mod pi;

use anyhow::{Context, Result};
use serde_json::{Map, Value};
use crate::subagents::SubagentEvent;
use std::collections::HashMap;
use std::path::Path;
use std::path::PathBuf;
use tomo_proto::{AgentCommand, AgentKind, AgentSession, AgentState, Config, IntegrationLevel, IntegrationStatus, Integrations};
pub type ProviderFlags = fn(resume: Option<&str>, launch_dir: &Path) -> (Vec<String>, Option<String>);

pub struct Provider {
    pub kind: AgentKind,
    pub flags: ProviderFlags,
    pub resume_without_session: Option<&'static str>,
    /// Environment for a resume only, such as a switch that continues a turn that a daemon restart cut off.
    pub resume_env: &'static [(&'static str, &'static str)],
    /// The provider sends an event when a session ends normally. Then a process that ends without one is dead.
    pub reports_end: bool,
    /// A hook counts only while the pane runs the provider's process. Codex can run a session in a shared server
    /// that keeps the environment, and so the pane, of whichever terminal started it.
    pub hooks_need_process: bool,
    pub hook_outcome: fn(&Value) -> HookOutcome,
    pub detects: fn(&Program) -> bool,
    pub nested_env: &'static [&'static str],
    pub write_launch_file: fn(launch_dir: &Path, tomo_bin: &Path) -> Result<()>,
    pub install: fn(home: &Path, tomo_bin: &Path) -> Result<()>,
    pub installed: fn(home: &Path) -> bool,
    pub gap: fn(home: &Path, agent: &Path) -> Option<Gap>,
    pub sessions: fn(home: &Path, cwd: &Path) -> Vec<AgentSession>,
    /// How `scan` finds the sessions of every folder.
    pub scan: Scan,
    /// The message text of one line of a session file: what the user or the agent wrote, without tool calls,
    /// tool output, or thinking. `None` for every other line.
    pub transcript_text: fn(line: &str) -> Option<String>,
    /// The message text of one whole session, for a provider that keeps its sessions in a database, not in a file.
    pub transcript_messages: Option<fn(home: &Path, session: &AgentSession) -> Vec<String>>,
    /// Child programs of the agent that a sleep may end, because they hold no work.
    pub sleep_safe_children: &'static [&'static str],
    /// The `app` the agent names in an OSC 7501 status report.
    pub status_app: &'static str,
    /// Whether the provider saved the session, so a resume can find it. Claude saves no file before the first turn.
    pub session_saved: fn(home: &Path, session_ref: &str) -> bool,
    /// The session that the agent's command line resumes, for an agent with no hooks to report it.
    pub argv_session: fn(cmd: &str) -> Option<String>,
    /// The file of a session, for an agent whose pane can name its session by the path of that file.
    pub session_file: fn(home: &Path, session_id: &str) -> Option<PathBuf>,
}

/// A session of the store of a provider, with the folder that it ran in.
#[derive(Debug, Clone)]
pub struct Found {
    pub folder: PathBuf,
    pub session: AgentSession,
}

/// How a provider lists the sessions of every folder.
pub enum Scan {
    /// One file for each session. `parse` reads only the head of a file, and gives `None` for a file with no turn.
    Files { files: fn(home: &Path) -> Vec<PathBuf>, parse: fn(&Path) -> Option<Found> },
    /// A store that answers a query: at most `limit` sessions with activity at or after `since_ms`, newest first.
    Query(fn(home: &Path, since_ms: u64, limit: usize) -> Vec<Found>),
}

/// What an installed provider still needs before Tomo sees its lifecycle events.
pub struct Gap {
    pub level: IntegrationLevel,
    pub reason: &'static str,
}

pub fn no_gap(_home: &Path, _agent: &Path) -> Option<Gap> {
    None
}

pub fn no_argv_session(_cmd: &str) -> Option<String> {
    None
}

pub fn no_session_file(_home: &Path, _session_id: &str) -> Option<PathBuf> {
    None
}

pub fn no_launch_file(_launch_dir: &Path, _tomo_bin: &Path) -> Result<()> {
    Ok(())
}

pub fn no_transcript(_line: &str) -> Option<String> {
    None
}

/// The resume line after a sleep. It names no model: a Claude session file drops the `[1m]` of a 1M-context
/// model, so a model flag from it would shrink the context. The agent resumes with its configured model.
pub fn wake_line(config: &Config, kind: AgentKind, session_ref: &str, launch_dir: &Path) -> String {
    launch(config, kind, Some(session_ref), launch_dir, &[]).line()
}

pub fn provider(kind: AgentKind) -> &'static Provider {
    match kind {
        AgentKind::Claude => &claude::PROVIDER,
        AgentKind::Codex => &codex::PROVIDER,
        AgentKind::Pi => &pi::PROVIDER,
        AgentKind::OpenCode => &opencode::PROVIDER,
    }
}

pub fn table() -> [&'static Provider; 4] {
    AgentKind::all().map(provider)
}

/// Each name that a pane can give to a session: its id, and the path of its file when the agent has one.
pub fn session_refs(home: &Path, kind: AgentKind, session_id: &str) -> Vec<String> {
    let file = (provider(kind).session_file)(home, session_id).map(|p| p.to_string_lossy().into_owned());
    std::iter::once(session_id.to_string()).chain(file).collect()
}

/// A running process, as the monitor sees it: the program name, the program of
/// `argv[0]`, and the whole command line.
pub struct Program<'a> {
    pub name: &'a str,
    pub argv0: &'a str,
    pub cmd: &'a str,
}

fn basename(program: &str) -> &str {
    program.rsplit('/').next().unwrap_or(program)
}

pub fn detect(name: &str, cmd: &str) -> Option<AgentKind> {
    let program = Program { name: basename(name), argv0: basename(cmd.split_whitespace().next().unwrap_or("")), cmd };
    table().into_iter().find(|p| (p.detects)(&program)).map(|p| p.kind)
}

pub fn by_status_app(app: &str) -> Option<AgentKind> {
    table().into_iter().find(|p| p.status_app == app).map(|p| p.kind)
}

pub fn argv_session(kind: AgentKind, cmd: &str) -> Option<String> {
    (provider(kind).argv_session)(cmd)
}

/// True for a variable that marks the process as a child of an agent. A name
/// that ends with `*` matches every variable with that prefix.
pub fn marks_nested_agent(key: &str) -> bool {
    table().into_iter().flat_map(|p| p.nested_env).any(|name| match name.strip_suffix('*') {
        Some(prefix) => key.starts_with(prefix),
        None => key == *name,
    })
}

pub struct HookOutcome {
    pub state: Option<AgentState>,
    pub session_ref: Option<String>,
    /// What the event says about a subagent. A provider without subagents leaves it `None`.
    pub subagent: Option<SubagentEvent>,
    /// The state applies only to an agent that works or waits: it ends a turn that sent no stop event, such as an interrupt.
    pub only_if_busy: bool,
    /// What the agent asks, when the event makes it wait: the question, or the command it wants to run.
    pub question: Option<String>,
    /// What the agent starts to do, when the event is a tool call.
    pub activity: Option<String>,
}

const QUESTION_CHARS: usize = 200;

/// The question that a tool call puts to the user: the first question of an ask tool, the command of a shell tool,
/// the file of an edit, or the tool name.
pub fn ask_text(tool_name: &str, input: &Value) -> String {
    let question = input.get("questions").and_then(|q| q.get(0)).and_then(|q| str_field(q, "question")).map(str::to_string);
    let command = match input.get("command") {
        Some(Value::String(c)) => Some(c.clone()),
        Some(Value::Array(parts)) => Some(parts.iter().filter_map(Value::as_str).collect::<Vec<_>>().join(" ")),
        _ => None,
    };
    let file = ["file_path", "path", "filePath"].iter().find_map(|k| str_field(input, k));
    let text = question
        .or_else(|| command.map(|c| format!("{tool_name}: {c}")))
        .or_else(|| file.map(|f| format!("{tool_name} {f}")))
        .unwrap_or_else(|| format!("use {tool_name}"));
    clip_question(&text)
}

const ACTIVITY_CHARS: usize = 120;

/// What a tool call does, in a few words for a row: the tool and its command, file, pattern, address, or task. A
/// path inside `cwd` is shown relative to it.
pub fn activity_text(tool_name: &str, input: &Value, cwd: Option<&str>) -> String {
    let command = match input.get("command") {
        Some(Value::String(c)) => Some(c.clone()),
        Some(Value::Array(parts)) => Some(parts.iter().filter_map(Value::as_str).collect::<Vec<_>>().join(" ")),
        _ => None,
    };
    let detail = command.or_else(|| ["file_path", "path", "filePath", "pattern", "url", "query", "description"].iter().find_map(|k| str_field(input, k)).map(str::to_string));
    let relative = |d: String| match cwd.map(|c| format!("{}/", c.trim_end_matches('/'))) {
        Some(prefix) if d.starts_with(&prefix) => d[prefix.len()..].to_string(),
        _ => d,
    };
    clip_to(&detail.map(relative).map_or_else(|| tool_name.to_string(), |d| format!("{tool_name} {d}")), ACTIVITY_CHARS)
}

pub fn clip_question(text: &str) -> String {
    clip_to(text, QUESTION_CHARS)
}

fn clip_to(text: &str, max: usize) -> String {
    let one_line = text.split_whitespace().collect::<Vec<_>>().join(" ");
    match one_line.char_indices().nth(max) {
        Some((cut, _)) => format!("{}…", &one_line[..cut]),
        None => one_line,
    }
}

pub struct SpawnPlan {
    pub env: Vec<(String, String)>,
    pub argv: Vec<String>,
    pub session_ref: Option<String>,
}

impl SpawnPlan {
    /// The line that a shell runs: `NAME=value ... command args`.
    pub fn line(&self) -> String {
        let env = self.env.iter().map(|(name, value)| format!("{name}={}", crate::agents::shell_quote(value)));
        env.chain(std::iter::once(crate::agents::shell_line(&self.argv))).collect::<Vec<_>>().join(" ")
    }
}

pub fn hook_outcome(kind: AgentKind, payload: &Value) -> HookOutcome {
    (provider(kind).hook_outcome)(payload)
}

fn str_field<'a>(v: &'a Value, key: &str) -> Option<&'a str> {
    v.get(key).and_then(Value::as_str).filter(|s| !s.is_empty())
}

/// The session of the pane, from a hook payload. An event from inside a subagent does not set it, so a subagent id
/// can never take the place of the root session that a resume needs.
fn root_session(payload: &Value) -> Option<String> {
    str_field(payload, "session_id").filter(|_| str_field(payload, "agent_id").is_none()).map(str::to_string)
}

pub fn plan(kind: AgentKind, cmd: &AgentCommand, resume: Option<&str>, launch_dir: &Path, extra: &[String]) -> SpawnPlan {
    let (flags, session_ref) = (provider(kind).flags)(resume, launch_dir);
    let argv = std::iter::once(cmd.command.clone()).chain(cmd.args.iter().cloned()).chain(flags).chain(extra.iter().cloned()).collect();
    let env = resume.map_or_else(Vec::new, |_| provider(kind).resume_env.iter().map(|(name, value)| (name.to_string(), value.to_string())).collect());
    SpawnPlan { env, argv, session_ref }
}

/// The command of `kind` from the config, with the flags of its provider and `extra`.
pub fn launch(config: &Config, kind: AgentKind, resume: Option<&str>, launch_dir: &Path, extra: &[String]) -> SpawnPlan {
    let key = kind.label().to_lowercase();
    let cmd = config.agents.get(&key).cloned().unwrap_or(AgentCommand { command: key, args: vec![] });
    plan(kind, &cmd, resume, launch_dir, extra)
}

fn merge_hooks(existing: &mut Value, additions: &Value, marker: &str) -> bool {
    let root = match existing {
        Value::Object(m) => m,
        other => {
            *other = Value::Object(Map::new());
            other.as_object_mut().unwrap()
        }
    };
    let hooks = root.entry("hooks").or_insert_with(|| Value::Object(Map::new()));
    if !hooks.is_object() {
        *hooks = Value::Object(Map::new());
    }
    let hooks = hooks.as_object_mut().unwrap();
    let mut changed = false;
    for (event, entries) in additions.as_object().into_iter().flatten() {
        let list = hooks.entry(event.clone()).or_insert_with(|| Value::Array(vec![]));
        if !list.is_array() {
            *list = Value::Array(vec![]);
        }
        let arr = list.as_array_mut().unwrap();
        let wanted = entries.as_array().cloned().unwrap_or_default();
        let current: Vec<Value> = arr.iter().filter(|e| e.to_string().contains(marker)).cloned().collect();
        if current != wanted {
            arr.retain(|e| !e.to_string().contains(marker));
            arr.extend(wanted);
            changed = true;
        }
    }
    changed
}

fn merge_into_file(path: &Path, additions: &Value, marker: &str) -> Result<()> {
    let mut existing: Value = match std::fs::read_to_string(path) {
        Ok(text) if !text.trim().is_empty() => serde_json::from_str(&text).with_context(|| format!("parse {}", path.display()))?,
        _ => Value::Object(Map::new()),
    };
    if merge_hooks(&mut existing, additions, marker) {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        std::fs::write(path, serde_json::to_string_pretty(&existing)?)?;
    }
    Ok(())
}

/// The files Tomo writes for its own agent starts, in the data directory.
pub fn write_launch_files(launch_dir: &Path, tomo_bin: &Path) -> Result<()> {
    table().into_iter().try_for_each(|p| (p.write_launch_file)(launch_dir, tomo_bin))
}

/// The user-level hooks and extensions, so an agent started by hand also reports.
pub fn install(tomo_bin: &Path) -> Result<()> {
    let home = dirs::home_dir().context("no home dir")?;
    table().into_iter().try_for_each(|p| (p.install)(&home, tomo_bin))
}

pub fn installed() -> Integrations {
    let home = dirs::home_dir().unwrap_or_default();
    Integrations {
        claude_hooks: (claude::PROVIDER.installed)(&home),
        codex_hooks: (codex::PROVIDER.installed)(&home),
        pi_extension: (pi::PROVIDER.installed)(&home),
        opencode_plugin: Some((opencode::PROVIDER.installed)(&home)),
    }
}

/// Health of each agent integration, from what is actually installed on this machine.
/// An installed agent that works only in part is a diagnostic. A missing binary is not a problem.
pub fn record_health(inner: &mut crate::daemon::Inner, list: &[IntegrationStatus]) {
    for s in list {
        let problem = matches!(s.level, IntegrationLevel::Partial | IntegrationLevel::ProcessOnly)
            .then(|| s.reason.clone().unwrap_or_else(|| "partial integration".to_string()));
        crate::daemon::Daemon::diagnostic_on_change(inner, "integrations", &s.kind.label().to_lowercase(), problem);
    }
}

/// Every session that the agents themselves store for `cwd`, newest first.
/// Tomo only reads these stores; it never writes to them.
pub fn sessions(home: &Path, cwd: &Path, limit: usize) -> Vec<AgentSession> {
    let mut list: Vec<AgentSession> = table().into_iter().flat_map(|p| (p.sessions)(home, cwd)).collect();
    list.sort_by_key(|s| std::cmp::Reverse(s.updated_at_ms));
    list.truncate(limit);
    list
}

/// The modification time and the size of a session file. A file with the same stamp gives the same parse.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Stamp {
    pub modified_ms: u64,
    pub len: u64,
}

fn stamp(path: &Path) -> Option<Stamp> {
    let meta = std::fs::metadata(path).ok()?;
    let modified_ms = meta.modified().ok()?.duration_since(std::time::UNIX_EPOCH).ok()?.as_millis() as u64;
    Some(Stamp { modified_ms, len: meta.len() })
}

/// The parse of each session file that a scan read, by path. A scan keeps only the files that it listed.
#[derive(Default)]
pub struct ScanCache(HashMap<PathBuf, (Stamp, Option<Found>)>);

impl ScanCache {
    fn parse(&mut self, path: &Path, stamp: Stamp, parse: fn(&Path) -> Option<Found>) -> Option<Found> {
        match self.0.get(path) {
            Some((kept, found)) if *kept == stamp => found.clone(),
            _ => {
                let found = parse(path);
                self.0.insert(path.to_path_buf(), (stamp, found.clone()));
                found
            }
        }
    }
}

/// The sessions of every provider and every folder, newest first: at most `limit`, with activity at or after
/// `since_ms`, and none that `skip` takes. A file scan lists and stats every session file, and parses only the
/// newest files until it has `limit` sessions. `cache` keeps each parse until its file changes.
pub fn scan(home: &Path, since_ms: u64, limit: usize, skip: &dyn Fn(&Found) -> bool, cache: &mut ScanCache) -> Vec<Found> {
    let mut files: Vec<(Stamp, PathBuf, fn(&Path) -> Option<Found>)> = table()
        .into_iter()
        .flat_map(|p| match p.scan {
            Scan::Files { files, parse } => files(home).into_iter().filter_map(|path| stamp(&path).map(|s| (s, path, parse))).collect(),
            Scan::Query(_) => Vec::new(),
        })
        .filter(|(s, _, _)| s.modified_ms >= since_ms)
        .collect();
    files.sort_by_key(|(s, path, _)| (std::cmp::Reverse(s.modified_ms), path.clone()));
    let listed: std::collections::HashSet<&PathBuf> = files.iter().map(|(_, path, _)| path).collect();
    cache.0.retain(|path, _| listed.contains(path));
    let from_files: Vec<Found> = files.iter().filter_map(|(s, path, parse)| cache.parse(path, *s, *parse)).filter(|f| !skip(f)).take(limit).collect();
    let from_queries = table().into_iter().flat_map(|p| match p.scan {
        Scan::Query(query) => query(home, since_ms, limit),
        Scan::Files { .. } => Vec::new(),
    });
    let mut all: Vec<Found> = from_files.into_iter().chain(from_queries.filter(|f| !skip(f))).collect();
    all.sort_by_key(|f| std::cmp::Reverse(f.session.updated_at_ms));
    all.truncate(limit);
    all
}

const MAX_SCAN_LINES: usize = 400;
const MAX_HEAD_BYTES: usize = 1 << 20;
const MAX_LINE_BYTES: usize = 256 << 10;

/// Reads only the first lines: a long session file can be hundreds of megabytes. A scan needs only the cwd, the
/// title and the first prompt.
fn read_head(path: &Path) -> Vec<String> {
    let Ok(f) = std::fs::File::open(path) else { return Vec::new() };
    head_lines(std::io::BufReader::new(f), HeadLimits { lines: MAX_SCAN_LINES, bytes: MAX_HEAD_BYTES, line_bytes: MAX_LINE_BYTES })
}

struct HeadLimits {
    lines: usize,
    bytes: usize,
    line_bytes: usize,
}

/// The first lines, up to `limits.bytes` of kept lines. A line over `limits.line_bytes`, such as a pasted image, is skipped
/// and never held in memory whole.
fn head_lines(mut reader: impl std::io::BufRead, limits: HeadLimits) -> Vec<String> {
    use std::io::{BufRead, Read};
    let mut lines = Vec::new();
    let mut kept = 0;
    while lines.len() < limits.lines {
        let mut buf = Vec::new();
        match (&mut reader).take(limits.line_bytes as u64 + 1).read_until(b'\n', &mut buf) {
            Ok(0) | Err(_) => break,
            Ok(_) => {}
        }
        if buf.last() != Some(&b'\n') && buf.len() > limits.line_bytes {
            if skip_line(&mut reader).is_err() {
                break;
            }
            continue;
        }
        kept += buf.len();
        if kept > limits.bytes {
            break;
        }
        let text = buf.strip_suffix(b"\n").map_or(&buf[..], |t| t.strip_suffix(b"\r").unwrap_or(t));
        let Ok(line) = std::str::from_utf8(text) else { break };
        lines.push(line.to_string());
    }
    lines
}

fn skip_line(reader: &mut impl std::io::BufRead) -> std::io::Result<()> {
    loop {
        let chunk = reader.fill_buf()?;
        if chunk.is_empty() {
            return Ok(());
        }
        match chunk.iter().position(|&b| b == b'\n') {
            Some(i) => {
                reader.consume(i + 1);
                return Ok(());
            }
            None => {
                let n = chunk.len();
                reader.consume(n);
            }
        }
    }
}

pub(crate) fn jsonl_files(dir: &Path, depth: usize) -> Vec<PathBuf> {
    let Ok(entries) = std::fs::read_dir(dir) else { return Vec::new() };
    entries
        .flatten()
        .flat_map(|e| {
            let p = e.path();
            if p.is_dir() && depth > 0 {
                jsonl_files(&p, depth - 1)
            } else if p.extension().is_some_and(|x| x == "jsonl") {
                vec![p]
            } else {
                Vec::new()
            }
        })
        .collect()
}

fn modified_at_ms(path: &Path) -> Option<u64> {
    let meta = std::fs::metadata(path).ok()?;
    Some(meta.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_millis() as u64).unwrap_or(0))
}

fn is_prompt(text: &str) -> bool {
    let t = text.trim_start();
    !t.is_empty() && !t.starts_with('<') && !t.starts_with("# AGENTS.md")
}

fn clip(text: &str) -> String {
    let one_line: String = text.split_whitespace().collect::<Vec<_>>().join(" ");
    one_line.chars().take(120).collect()
}

/// A provider may run its agent binary to check what its files cannot show, so call this outside the daemon lock.
pub fn status(config: &Config) -> Vec<IntegrationStatus> {
    let home = dirs::home_dir().unwrap_or_default();
    table()
        .into_iter()
        .map(|p| {
            let kind = p.kind;
            let key = kind.label().to_lowercase();
            let command = config.agents.get(&key).map(|a| a.command.clone()).unwrap_or(key);
            let Some(agent) = crate::config::resolve_program(&command) else {
                return IntegrationStatus {
                    kind,
                    level: IntegrationLevel::Unavailable,
                    binary: None,
                    lifecycle: false,
                    resume: false,
                    reason: Some(format!("{command} not found on PATH")),
                };
            };
            let gap = (p.gap)(&home, &agent);
            let binary = Some(agent);
            match gap {
                None => IntegrationStatus { kind, level: IntegrationLevel::Full, binary, lifecycle: true, resume: true, reason: None },
                Some(gap) => IntegrationStatus { kind, level: gap.level, binary, lifecycle: false, resume: true, reason: Some(gap.reason.to_string()) },
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agents::shell_line;

    #[test]
    fn merge_is_additive_and_idempotent() {
        let mut existing = serde_json::json!({ "hooks": { "Stop": [ { "hooks": [ { "type": "command", "command": "other" } ] } ] }, "theme": "dark" });
        let additions = codex::hooks_entries(Path::new("/usr/local/bin/tomo"));
        assert!(merge_hooks(&mut existing, &additions, "hook codex"));
        assert_eq!(existing["hooks"]["Stop"].as_array().unwrap().len(), 2);
        assert_eq!(existing["theme"], "dark");
        assert!(!merge_hooks(&mut existing, &additions, "hook codex"));
        assert_eq!(existing["hooks"]["Stop"].as_array().unwrap().len(), 2);
        let moved = codex::hooks_entries(Path::new("/opt/tomo/bin/tomo"));
        assert!(merge_hooks(&mut existing, &moved, "hook codex"));
        assert_eq!(existing["hooks"]["Stop"].as_array().unwrap().len(), 2);
        assert!(existing["hooks"]["Stop"].to_string().contains("/opt/tomo/bin/tomo"));
    }

    #[test]
    fn detects_agents_by_name_or_command() {
        assert_eq!(detect("claude", ""), Some(AgentKind::Claude));
        assert_eq!(detect("codex-aarch64-apple-darwin", ""), Some(AgentKind::Codex));
        assert_eq!(detect("node", "node /x/pi-coding-agent/dist/cli.js"), Some(AgentKind::Pi));
        assert_eq!(detect("zsh", "-zsh"), None);
    }

    #[test]
    fn detect_agent_reads_argv0_and_misses_launcher_paths() {
        assert_eq!(
            detect("2.1.273", "claude --settings /d/claude-hooks.json --session-id s"),
            Some(AgentKind::Claude),
            "a versioned native binary is found by argv[0]"
        );
        assert_eq!(detect("node", "/Users/me/.local/bin/claude --resume s"), Some(AgentKind::Claude));
        assert_eq!(detect("codex-aarch64-apple-darwin", "/x/codex-aarch64-apple-darwin resume abc"), Some(AgentKind::Codex));
        assert_eq!(detect("node", "node /opt/homebrew/bin/codex resume abc"), None, "an npm shim is found only through its native child");
        assert_eq!(detect("node", "pi"), Some(AgentKind::Pi), "process.title rewrites argv[0] to pi");
        assert_eq!(
            detect("node", "node /opt/homebrew/bin/pi -e /d/tomo-status.ts --session-id s"),
            None,
            "before process.title runs, the npm symlink path hides pi"
        );
        assert_eq!(detect("claude-trace", "claude-trace"), None);
        assert_eq!(detect("pip", "pip install x"), None);
    }

    #[test]
    fn detect_agent_ignores_programs_that_only_mention_a_provider() {
        assert_eq!(detect("vim", "vim /src/pi-coding-agent/README.md"), None);
        assert_eq!(detect("codexbar", "codexbar"), None);
        assert_eq!(detect("codex", "codex"), Some(AgentKind::Codex), "the plain binary name still counts");
        assert_eq!(
            detect("node", "node --max-old-space-size=8192 /x/pi-coding-agent/dist/cli.js"),
            Some(AgentKind::Pi),
            "a runtime flag before the script still counts"
        );
    }

    fn rust_files(dir: &Path) -> Vec<PathBuf> {
        std::fs::read_dir(dir)
            .into_iter()
            .flatten()
            .flatten()
            .map(|e| e.path())
            .flat_map(|p| if p.is_dir() { rust_files(&p) } else { vec![p] })
            .filter(|p| p.extension().is_some_and(|x| x == "rs"))
            .collect()
    }

    /// `store.rs` keeps the text of the enum, and the Usage addon fetches for
    /// each provider. Every other decision by provider belongs in this folder.
    #[test]
    fn only_provider_modules_branch_on_a_provider() {
        let src = Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
        let nouns = [
            "agentkind::claude",
            "agentkind::codex",
            "agentkind::pi",
            "hook claude",
            "hook codex",
            "claudecode",
            "codex_thread",
            "pi_coding_agent",
            ".claude/",
            ".codex/",
            ".pi/",
        ];
        let hits: Vec<String> = rust_files(&src)
            .into_iter()
            .filter(|p| !p.starts_with(src.join("providers")) && !p.starts_with(src.join("addons/usage")) && !p.ends_with("store.rs"))
            .flat_map(|path| {
                let text = std::fs::read_to_string(&path).unwrap_or_default();
                let code = text.split("#[cfg(test)]").next().unwrap_or_default().to_lowercase();
                code.lines()
                    .enumerate()
                    .filter_map(|(i, line)| nouns.iter().find(|n| line.contains(**n)).map(|n| format!("{}:{}: {n}", path.display(), i + 1)))
                    .collect::<Vec<_>>()
            })
            .collect();
        assert!(hits.is_empty(), "only a provider module may branch on a provider:\n{}", hits.join("\n"));
    }

    #[test]
    fn nested_agent_markers_name_the_parent_agent() {
        for key in ["CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT", "CODEX_THREAD_ID", "CODEX_SANDBOX", "CODEX_SANDBOX_NETWORK_DISABLED", "PI_CODING_AGENT"] {
            assert!(marks_nested_agent(key), "{key}");
        }
        for key in ["PATH", "TOMO_PANE_ID", "CLAUDE", "PI_HOME", "EDITOR"] {
            assert!(!marks_nested_agent(key), "{key}");
        }
    }

    #[test]
    fn lists_claude_and_codex_sessions_for_one_cwd_only() {
        let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
        let home = std::env::temp_dir().join(format!("tomo-sessions-{}-{nanos}", std::process::id()));
        let cwd = Path::new("/w/one");
        let cdir = claude::project_dir(&home, cwd);
        std::fs::create_dir_all(&cdir).unwrap();
        std::fs::write(
            cdir.join("abc.jsonl"),
            "{\"type\":\"user\",\"gitBranch\":\"feat/x\",\"message\":{\"content\":\"<local-command-caveat>skip</local-command-caveat>\"}}\n{\"type\":\"user\",\"message\":{\"content\":[{\"type\":\"text\",\"text\":\"fix the   login   bug\"}]}}\n{\"type\":\"assistant\"}\n{\"type\":\"ai-title\",\"aiTitle\":\"Login fix\"}\n",
        )
        .unwrap();
        std::fs::write(cdir.join("empty.jsonl"), "{\"type\":\"mode\"}\n").unwrap();
        let sdir = home.join(".codex/sessions/2026/09/14");
        std::fs::create_dir_all(&sdir).unwrap();
        std::fs::write(sdir.join("rollout-a.jsonl"), "{\"type\":\"session_meta\",\"payload\":{\"id\":\"c1\",\"cwd\":\"/w/one\"}}\n{\"type\":\"event_msg\",\"payload\":{\"type\":\"user_message\",\"message\":\"add tests\"}}\n").unwrap();
        std::fs::write(sdir.join("rollout-b.jsonl"), "{\"type\":\"session_meta\",\"payload\":{\"id\":\"c2\",\"cwd\":\"/w/other\"}}\n").unwrap();
        let out = sessions(&home, cwd, 10);
        let ids: Vec<&str> = out.iter().map(|s| s.id.as_str()).collect();
        assert!(ids.contains(&"abc") && ids.contains(&"c1") && !ids.contains(&"c2") && !ids.contains(&"empty"), "{ids:?}");
        let claude_session = out.iter().find(|s| s.id == "abc").unwrap();
        assert_eq!(claude_session.title.as_deref(), Some("Login fix"));
        assert_eq!(claude_session.branch.as_deref(), Some("feat/x"));
        assert_eq!(claude_session.turns, 3);
        let codex_session = out.iter().find(|s| s.id == "c1").unwrap();
        assert_eq!(codex_session.title.as_deref(), Some("add tests"));
        assert!(out.iter().all(|s| s.kind != AgentKind::Pi), "Pi keeps no session store that Tomo reads");
        let _ = std::fs::remove_dir_all(&home);
    }

    #[test]
    fn a_head_skips_a_huge_line_and_stops_at_the_byte_cap() {
        let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
        let home = std::env::temp_dir().join(format!("tomo-head-{}-{nanos}", std::process::id()));
        let cwd = Path::new("/w/huge");
        let file = claude::project_dir(&home, cwd).join("huge.jsonl");
        let snapshot = format!("{{\"type\":\"file-history-snapshot\",\"data\":\"{}\"}}\n", "x".repeat(3 * MAX_HEAD_BYTES));
        write_at(&file, &format!("{snapshot}{}", claude_line("/w/huge", "after the snapshot")), 1_000);
        assert_eq!(read_head(&file), vec![claude_line("/w/huge", "after the snapshot").trim_end().to_string()]);
        let found = sessions(&home, cwd, 10);
        assert_eq!(found.iter().map(|s| s.title.as_deref()).collect::<Vec<_>>(), vec![Some("after the snapshot")]);
        let _ = std::fs::remove_dir_all(&home);

        let limits = |bytes| HeadLimits { lines: 10, bytes, line_bytes: 8 };
        let text = "ab\r\n0123456789\ncd\nef";
        assert_eq!(head_lines(text.as_bytes(), limits(100)), ["ab", "cd", "ef"]);
        assert_eq!(head_lines(text.as_bytes(), limits(7)), ["ab", "cd"], "the byte cap counts only the lines that it keeps");
        assert_eq!(head_lines("0123456789".as_bytes(), limits(100)), Vec::<String>::new());
    }

    #[test]
    fn a_session_has_its_id_and_the_path_of_its_file_as_refs() {
        let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
        let home = std::env::temp_dir().join(format!("tomo-refs-{}-{nanos}", std::process::id()));
        let file = pi::cwd_dir(&home, Path::new("/w/pi")).join("2026-11-18T10-00-00-000Z_p1.jsonl");
        write_at(&file, "{\"type\":\"session\",\"id\":\"p1\"}\n", 1_000);
        assert_eq!(session_refs(&home, AgentKind::Pi, "p1"), ["p1".to_string(), file.to_string_lossy().into_owned()]);
        assert_eq!(session_refs(&home, AgentKind::Pi, "p2"), ["p2"]);
        assert_eq!(session_refs(&home, AgentKind::Claude, "p1"), ["p1"]);
        let _ = std::fs::remove_dir_all(&home);
    }

    fn write_at(path: &Path, text: &str, modified_ms: u64) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, text).unwrap();
        let at = std::time::UNIX_EPOCH + std::time::Duration::from_millis(modified_ms);
        std::fs::File::options().write(true).open(path).unwrap().set_modified(at).unwrap();
    }

    fn claude_line(cwd: &str, text: &str) -> String {
        format!("{{\"type\":\"user\",\"cwd\":\"{cwd}\",\"message\":{{\"content\":\"{text}\"}}}}\n")
    }

    /// Sessions of three providers in four folders. The last argument of `write_at` is the time of the last change.
    fn scan_home() -> PathBuf {
        let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
        let home = std::env::temp_dir().join(format!("tomo-scan-{}-{nanos}", std::process::id()));
        let projects = home.join(".claude/projects");
        write_at(&projects.join("-w-a/c-new.jsonl"), &claude_line("/w/a", "newest"), 5_000);
        write_at(&projects.join("-w-a/c-old.jsonl"), &claude_line("/w/a", "oldest"), 1_000);
        write_at(&projects.join("-w-b-c/c-dot.jsonl"), &claude_line("/w/b.c", "dotted folder"), 4_000);
        write_at(&projects.join("-w-a/c-empty.jsonl"), "{\"type\":\"mode\"}\n", 6_000);
        write_at(&projects.join("-w-a/c-new/subagents/agent-1.jsonl"), &claude_line("/w/a", "a subagent"), 7_000);
        write_at(
            &home.join(".codex/sessions/2026/11/18/rollout-x.jsonl"),
            "{\"type\":\"session_meta\",\"payload\":{\"id\":\"x1\",\"cwd\":\"/w/x\"}}\n{\"type\":\"event_msg\",\"payload\":{\"type\":\"user_message\",\"message\":\"codex task\"}}\n",
            3_000,
        );
        write_at(
            &home.join(".pi/agent/sessions/--w-p--/1_p1.jsonl"),
            "{\"type\":\"session\",\"id\":\"p1\",\"cwd\":\"/w/p\"}\n{\"type\":\"message\",\"message\":{\"role\":\"user\",\"content\":\"pi task\"}}\n",
            2_000,
        );
        home
    }

    fn ids(found: &[Found]) -> Vec<&str> {
        found.iter().map(|f| f.session.id.as_str()).collect()
    }

    #[test]
    fn a_scan_finds_the_sessions_of_every_folder_newest_first() {
        let home = scan_home();
        let mut cache = ScanCache::default();
        let found = scan(&home, 0, 10, &|_| false, &mut cache);
        assert_eq!(ids(&found), vec!["c-new", "c-dot", "x1", "p1", "c-old"]);
        let folders: Vec<&Path> = found.iter().map(|f| f.folder.as_path()).collect();
        assert_eq!(folders, vec![Path::new("/w/a"), Path::new("/w/b.c"), Path::new("/w/x"), Path::new("/w/p"), Path::new("/w/a")]);
        assert_eq!(found[0].session.title.as_deref(), Some("newest"));
        assert_eq!(found[2].session.kind, AgentKind::Codex);
        assert_eq!(found[3].session.kind, AgentKind::Pi);
        let _ = std::fs::remove_dir_all(&home);
    }

    #[test]
    fn a_scan_keeps_to_its_limit_its_start_time_and_its_skips() {
        let home = scan_home();
        let mut cache = ScanCache::default();
        assert_eq!(ids(&scan(&home, 0, 2, &|_| false, &mut cache)), vec!["c-new", "c-dot"]);
        assert_eq!(ids(&scan(&home, 3_000, 10, &|_| false, &mut cache)), vec!["c-new", "c-dot", "x1"]);
        assert_eq!(ids(&scan(&home, 0, 2, &|f| f.session.id == "c-new", &mut cache)), vec!["c-dot", "x1"], "a skipped session leaves room for the next");
        let _ = std::fs::remove_dir_all(&home);
    }

    #[test]
    fn a_scan_parses_only_what_it_needs_and_again_after_a_change() {
        let home = scan_home();
        let mut cache = ScanCache::default();
        scan(&home, 0, 1, &|_| false, &mut cache);
        let parsed: Vec<String> = cache.0.iter().filter(|(_, (_, found))| found.is_some()).map(|(p, _)| p.file_stem().unwrap().to_string_lossy().into_owned()).collect();
        assert_eq!(parsed, vec!["c-new"]);
        assert_eq!(cache.0.len(), 2, "the newer file with no turn, and the newest session; no older file");
        let file = home.join(".claude/projects/-w-a/c-new.jsonl");
        write_at(&file, &claude_line("/w/moved", "changed"), 5_000);
        let again = scan(&home, 0, 1, &|_| false, &mut cache);
        assert_eq!(again[0].folder, Path::new("/w/moved"), "a new size is a new stamp");
        std::fs::remove_file(&file).unwrap();
        scan(&home, 0, 1, &|_| false, &mut cache);
        assert!(!cache.0.contains_key(&file), "a file that is gone leaves the cache");
        let _ = std::fs::remove_dir_all(&home);
    }

    fn agent_plan(kind: AgentKind, command: &str, args: &[&str], resume: Option<&str>, extra: &[&str]) -> SpawnPlan {
        let owned = |list: &[&str]| list.iter().map(|a| a.to_string()).collect::<Vec<_>>();
        let cmd = AgentCommand { command: command.into(), args: owned(args) };
        plan(kind, &cmd, resume, Path::new("/d"), &owned(extra))
    }

    fn state_of(kind: AgentKind, payload: Value) -> Option<AgentState> {
        hook_outcome(kind, &payload).state
    }

    #[test]
    fn claude_hook_mapping() {
        let waiting =
            hook_outcome(AgentKind::Claude, &serde_json::json!({"hook_event_name":"Notification","notification_type":"permission_prompt","session_id":"s1"}));
        assert_eq!(waiting.state, Some(AgentState::Waiting));
        assert_eq!(waiting.session_ref.as_deref(), Some("s1"));
        let done = hook_outcome(AgentKind::Codex, &serde_json::json!({"hook_event_name":"Stop"}));
        assert_eq!(done.state, Some(AgentState::Done));
        let interrupted = hook_outcome(AgentKind::Claude, &serde_json::json!({"hook_event_name":"Notification","notification_type":"idle_prompt"}));
        assert_eq!((interrupted.state, interrupted.only_if_busy), (Some(AgentState::Idle), true), "idle_prompt ends only a turn that works or waits");
    }

    #[test]
    fn pi_hook_mapping_prefers_session_file() {
        let o = hook_outcome(AgentKind::Pi, &serde_json::json!({"event":"ui_prompt_start","session_id":"id","session_file":"/f.jsonl"}));
        assert_eq!(o.state, Some(AgentState::Waiting));
        assert_eq!(o.session_ref.as_deref(), Some("/f.jsonl"));
        let quit = hook_outcome(AgentKind::Pi, &serde_json::json!({"event":"session_shutdown","reason":"quit"}));
        assert_eq!(quit.state, Some(AgentState::Exited));
    }

    /// Codex's trust override depends on the hooks of this machine, so the plan tests leave it out.
    fn without_trust(argv: Vec<String>) -> Vec<String> {
        let at = argv.iter().position(|a| a == "-c" && argv.get(argv.iter().position(|b| b == a).unwrap() + 1).is_some_and(|v| v.starts_with("hooks.state=")));
        argv.iter().enumerate().filter(|(i, _)| at.is_none_or(|c| *i != c && *i != c + 1)).map(|(_, a)| a.clone()).collect()
    }

    #[test]
    fn spawn_plan_builds_resume_and_fresh_commands() {
        let fresh = agent_plan(AgentKind::Claude, "claude", &[], None, &[]);
        assert!(fresh.session_ref.is_some());
        assert!(fresh.argv.contains(&"--session-id".to_string()));
        let resumed = agent_plan(AgentKind::Codex, "codex", &[], Some("abc"), &[]);
        assert_eq!(without_trust(resumed.argv), vec!["codex", "--no-daemon", "resume", "abc"]);
        assert_eq!(shell_line(&["a b".to_string(), "c'd".to_string()]), "'a b' 'c'\\''d'");
    }

    #[test]
    fn claude_spawn_plan_passes_settings_and_a_new_session_id() {
        let fresh = agent_plan(AgentKind::Claude, "claude", &["--model", "opus"], None, &["--verbose"]);
        let id = fresh.session_ref.clone().unwrap();
        assert!(uuid::Uuid::parse_str(&id).is_ok(), "{id}");
        assert_eq!(fresh.argv, ["claude", "--model", "opus", "--settings", "/d/claude-hooks.json", "--session-id", id.as_str(), "--verbose"]);
        assert_ne!(agent_plan(AgentKind::Claude, "claude", &[], None, &[]).session_ref, fresh.session_ref);
        let resumed = agent_plan(AgentKind::Claude, "claude", &[], Some("s1"), &[]);
        assert_eq!(resumed.argv, ["claude", "--settings", "/d/claude-hooks.json", "--resume", "s1"]);
        assert_eq!(resumed.session_ref.as_deref(), Some("s1"));
    }

    #[test]
    fn only_a_resume_carries_the_provider_resume_env() {
        let resumed = agent_plan(AgentKind::Claude, "claude", &[], Some("s1"), &[]);
        assert_eq!(resumed.line(), "CLAUDE_CODE_RESUME_INTERRUPTED_TURN=1 CLAUDE_CODE_RESUME_INTERRUPTED_TURN_MAX_AGE_MS=3600000 claude --settings /d/claude-hooks.json --resume s1");
        assert!(agent_plan(AgentKind::Claude, "claude", &[], None, &[]).env.is_empty(), "a fresh session starts with no resume switches");
        assert!(agent_plan(AgentKind::Codex, "codex", &[], Some("abc"), &[]).env.is_empty());
        assert_eq!(SpawnPlan { env: vec![("A".into(), "b c".into())], argv: vec!["x".into()], session_ref: None }.line(), "A='b c' x");
    }

    #[test]
    fn codex_spawn_plan_has_no_session_until_a_hook_reports_one() {
        let fresh = agent_plan(AgentKind::Codex, "codex", &["--full-auto"], None, &["-m", "o3"]);
        assert_eq!(without_trust(fresh.argv), ["codex", "--full-auto", "--no-daemon", "-m", "o3"]);
        assert_eq!(fresh.session_ref, None);
        let resumed = agent_plan(AgentKind::Codex, "codex", &["--full-auto"], Some("019a"), &["-m", "o3"]);
        assert_eq!(without_trust(resumed.argv), ["codex", "--full-auto", "--no-daemon", "resume", "019a", "-m", "o3"]);
        let last = agent_plan(AgentKind::Codex, "codex", &[], Some("--last"), &[]);
        assert_eq!(without_trust(last.argv), ["codex", "--no-daemon", "resume", "--last"]);
        assert_eq!(last.session_ref.as_deref(), Some("--last"), "the restore fallback flag comes back as a session reference");
        assert_eq!(provider(AgentKind::Codex).resume_without_session, Some("--last"));
        assert_eq!(provider(AgentKind::Claude).resume_without_session, None);
    }

    #[test]
    fn pi_spawn_plan_loads_the_extension_and_resumes_by_session_ref() {
        let fresh = agent_plan(AgentKind::Pi, "pi", &[], None, &[]);
        let id = fresh.session_ref.clone().unwrap();
        assert!(uuid::Uuid::parse_str(&id).is_ok(), "{id}");
        assert_eq!(fresh.argv, ["pi", "-e", "/d/tomo-status.ts", "--session-id", id.as_str()]);
        let file = "/h/.pi/agent/sessions/--w--/2026_s.jsonl";
        let resumed = agent_plan(AgentKind::Pi, "pi", &[], Some(file), &["--model", "x"]);
        assert_eq!(resumed.argv, ["pi", "-e", "/d/tomo-status.ts", "--session", file, "--model", "x"]);
        assert_eq!(resumed.session_ref.as_deref(), Some(file));
    }

    #[test]
    fn claude_hook_table() {
        use AgentState::*;
        let table = [
            ("SessionStart", Some(Idle)),
            ("UserPromptSubmit", Some(Working)),
            ("PreToolUse", Some(Working)),
            ("PostToolUse", Some(Working)),
            ("PostToolUseFailure", Some(Working)),
            ("PreCompact", Some(Working)),
            ("PermissionRequest", Some(Waiting)),
            ("Stop", Some(Done)),
            ("StopFailure", Some(Dead)),
            ("SessionEnd", Some(Exited)),
            ("PostCompact", None),
            ("SubagentStart", None),
            ("SubagentStop", None),
            ("Interrupt", None),
            ("", None),
        ];
        for kind in [AgentKind::Claude] {
            for (event, want) in table {
                assert_eq!(state_of(kind, serde_json::json!({ "hook_event_name": event, "session_id": "s" })), want, "{kind:?} {event}");
            }
            for t in ["permission_prompt", "elicitation_dialog", "elicitation_url_dialog", "agent_needs_input"] {
                assert_eq!(state_of(kind, serde_json::json!({ "hook_event_name": "Notification", "notification_type": t })), Some(Waiting), "{t}");
            }
            assert_eq!(state_of(kind, serde_json::json!({ "hook_event_name": "Notification", "notification_type": "idle_prompt" })), Some(Idle), "idle_prompt ends a turn that sent no Stop");
            for t in ["auth_success", ""] {
                assert_eq!(state_of(kind, serde_json::json!({ "hook_event_name": "Notification", "notification_type": t })), None, "{t}");
            }
        }
    }

    fn subagent_of(kind: AgentKind, payload: Value) -> Option<SubagentEvent> {
        hook_outcome(kind, &payload).subagent
    }

    #[test]
    fn claude_subagent_mapping() {
        let launch = serde_json::json!({ "hook_event_name": "PreToolUse", "tool_name": "Agent", "tool_input": { "description": "find the hook", "subagent_type": "Explore" } });
        assert_eq!(subagent_of(AgentKind::Claude, launch), Some(SubagentEvent::Launch { label: "Explore".into(), description: Some("find the hook".into()) }));
        let old_name = serde_json::json!({ "hook_event_name": "PreToolUse", "tool_name": "Task", "tool_input": { "prompt": "x" } });
        assert_eq!(subagent_of(AgentKind::Claude, old_name), Some(SubagentEvent::Launch { label: "general-purpose".into(), description: None }));
        let start = serde_json::json!({ "hook_event_name": "SubagentStart", "agent_id": "a1", "agent_type": "Explore" });
        assert_eq!(subagent_of(AgentKind::Claude, start), Some(SubagentEvent::Start { id: "a1".into(), label: "Explore".into(), description: None }));
        let stop = serde_json::json!({ "hook_event_name": "SubagentStop", "agent_id": "a1", "agent_type": "Explore" });
        assert_eq!(subagent_of(AgentKind::Claude, stop), Some(SubagentEvent::Stop { id: "a1".into() }));
        let inside = serde_json::json!({ "hook_event_name": "PreToolUse", "tool_name": "Read", "agent_id": "a1" });
        assert_eq!(subagent_of(AgentKind::Claude, inside), Some(SubagentEvent::Activity { id: "a1".into(), state: AgentState::Working }));
        let asks = serde_json::json!({ "hook_event_name": "PermissionRequest", "agent_id": "a1" });
        assert_eq!(subagent_of(AgentKind::Claude, asks), Some(SubagentEvent::Activity { id: "a1".into(), state: AgentState::Waiting }));
        let nested_launch = serde_json::json!({ "hook_event_name": "PreToolUse", "tool_name": "Agent", "agent_id": "a1" });
        assert!(matches!(subagent_of(AgentKind::Claude, nested_launch), Some(SubagentEvent::Activity { .. })), "a subagent's own tool call is its activity");
        assert_eq!(subagent_of(AgentKind::Claude, serde_json::json!({ "hook_event_name": "PreToolUse", "tool_name": "Read" })), None);
        assert_eq!(subagent_of(AgentKind::Claude, serde_json::json!({ "hook_event_name": "SubagentStart" })), None, "a start with no id is ignored");
        assert_eq!(subagent_of(AgentKind::Pi, serde_json::json!({ "event": "agent_start", "agent_id": "a1" })), None, "Pi reports no subagents");
    }

    #[test]
    fn hook_session_ref_ignores_missing_and_empty_ids() {
        assert_eq!(hook_outcome(AgentKind::Codex, &serde_json::json!({ "hook_event_name": "Stop", "session_id": "" })).session_ref, None);
        assert_eq!(hook_outcome(AgentKind::Codex, &serde_json::json!({ "hook_event_name": "Stop", "session_id": 7 })).session_ref, None);
        let o = hook_outcome(AgentKind::Codex, &serde_json::json!({ "hook_event_name": "UserPromptSubmit", "session_id": "019a" }));
        assert_eq!((o.state, o.session_ref.as_deref()), (Some(AgentState::Working), Some("019a")));
        assert_eq!(state_of(AgentKind::Claude, serde_json::json!({ "event": "agent_start" })), None, "a Pi payload means nothing to the Claude table");
        assert_eq!(state_of(AgentKind::Pi, serde_json::json!({ "hook_event_name": "Stop" })), None, "a Claude payload means nothing to the Pi table");
    }

    #[test]
    fn pi_event_table() {
        use AgentState::*;
        let table = [
            ("session_start", None, Some(Idle)),
            ("agent_start", None, Some(Working)),
            ("ui_prompt_end", None, Some(Working)),
            ("ui_prompt_start", None, Some(Waiting)),
            ("agent_settled", None, Some(Done)),
            ("session_shutdown", Some("quit"), Some(Exited)),
            ("session_shutdown", Some("reload"), None),
            ("session_shutdown", None, None),
            ("agent_end", None, None),
            ("turn_end", None, None),
        ];
        for (event, reason, want) in table {
            assert_eq!(state_of(AgentKind::Pi, serde_json::json!({ "event": event, "reason": reason })), want, "{event} {reason:?}");
        }
        let without_file = hook_outcome(AgentKind::Pi, &serde_json::json!({ "event": "session_start", "session_id": "id", "session_file": "" }));
        assert_eq!(without_file.session_ref.as_deref(), Some("id"));
    }

    #[test]
    fn installed_hook_events_all_translate_to_a_state() {
        let sorted_keys = |v: &Value| {
            let mut keys: Vec<String> = v.as_object().unwrap().keys().cloned().collect();
            keys.sort();
            keys
        };
        let claude_file = claude::hooks_settings(Path::new("/opt/My Tomo/tomo"));
        let claude_events = sorted_keys(&claude_file["hooks"]);
        assert_eq!(
            claude_events,
            ["Notification", "PermissionRequest", "PostToolUse", "PreToolUse", "SessionEnd", "SessionStart", "Stop", "SubagentStart", "SubagentStop", "UserPromptSubmit"]
        );
        assert_eq!(claude_file["hooks"]["PreToolUse"][0]["matcher"], "*");
        assert!(claude_file["hooks"]["Stop"][0].get("matcher").is_none());
        assert_eq!(claude_file["hooks"]["Stop"][0]["hooks"][0]["command"], "'/opt/My Tomo/tomo' hook claude");
        let codex_file = codex::hooks_entries(Path::new("/usr/local/bin/tomo"));
        let codex_events = sorted_keys(&codex_file);
        assert_eq!(
            codex_events,
            ["Interrupt", "PermissionRequest", "PostToolUse", "PreToolUse", "SessionEnd", "SessionStart", "Stop", "SubagentStart", "SubagentStop", "UserPromptSubmit"]
        );
        assert_eq!(codex_file["Interrupt"][0]["hooks"][0]["timeout"], 3, "Codex allows an Interrupt hook 3 s at most");
        assert_eq!(codex_file["Stop"][0]["hooks"][0]["command"], "/usr/local/bin/tomo hook codex");
        let installed = claude_events.iter().filter(|e| *e != "Notification").map(|e| (AgentKind::Claude, e)).chain(codex_events.iter().map(|e| (AgentKind::Codex, e)));
        for (kind, event) in installed {
            let o = hook_outcome(kind, &serde_json::json!({ "hook_event_name": event, "agent_id": "a1" }));
            assert!(o.state.is_some() || o.subagent.is_some(), "{kind:?} {event}");
        }
    }
}
