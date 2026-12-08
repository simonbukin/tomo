mod client;
mod print;

use anyhow::{anyhow, Context, Result};
use base64::Engine;
use clap::{Parser, Subcommand};
use serde_json::{json, Value};
use std::os::unix::fs::DirBuilderExt;
use std::path::PathBuf;
use tomo_proto::*;

#[derive(Parser)]
#[command(name = "tomo", version, about = "Tomo: repositories, worktrees, terminals, and agents from the command line")]
struct Cli {
    #[arg(long, global = true, help = "Print structured JSON")]
    json: bool,
    #[command(subcommand)]
    command: Cmd,
}

#[derive(Subcommand)]
enum Cmd {
    #[command(about = "Show daemon status and counts")]
    Status,
    #[command(about = "Join stdin and stdout to the daemon, and start it when it does not run. Another machine runs this over SSH")]
    Connect,
    #[command(about = "Print the manual for an agent that runs in a Tomo pane")]
    Skill,
    #[command(subcommand, about = "Control the tomod daemon")]
    Daemon(DaemonCmd),
    #[command(subcommand, about = "Known repositories")]
    Repo(RepoCmd),
    #[command(subcommand, about = "Spaces: a worktree of a project, or a loose space with a name and a folder")]
    Space(SpaceCmd),
    #[command(subcommand, about = "Other machines that this Tomo reaches over SSH")]
    Machine(MachineCmd),
    #[command(subcommand, about = "Forwards of a port of a space on another machine to this Mac")]
    Port(PortCmd),
    #[command(subcommand, about = "Git worktrees and their metadata")]
    Worktree(WorktreeCmd),
    #[command(subcommand, about = "Terminal panes")]
    Pane(PaneCmd),
    #[command(subcommand, about = "Terminal tabs")]
    Tab(TabCmd),
    #[command(subcommand, about = "Coding agents")]
    Agent(AgentCmd),
    #[command(about = "Processes that belong to worktrees")]
    Ps {
        #[arg(long, help = "Worktree id, or a path inside it, or '.'")]
        worktree: Option<String>,
    },
    #[command(about = "Paste a message into another agent. A first line says who sent it and how to reply")]
    Message {
        #[arg(help = "A space name or id, or an agent pane id. Put <machine>/ in front for another machine")]
        to: String,
        text: String,
    },
    #[command(about = "Raise attention for the current pane or worktree")]
    Notify {
        message: String,
        #[arg(long, default_value = "attention", value_parser = ["attention", "info"])]
        level: String,
        #[arg(long)]
        worktree: Option<String>,
    },
    #[command(subcommand, about = "Attention items")]
    Attention(AttentionCmd),
    #[command(about = "Receive an agent hook payload on stdin (used by hook configs)")]
    Hook {
        #[arg(value_parser = ["claude", "codex", "pi", "opencode"])]
        agent: String,
    },
    #[command(subcommand, about = "Agent hook and extension installation")]
    Integrations(IntegrationsCmd),
    #[command(subcommand, about = "Japanese towns that name new worktrees")]
    Towns(TownsCmd),
    #[command(about = "Agent sessions rooted at a worktree: Claude, Codex, Pi, and OpenCode")]
    Sessions {
        worktree: Option<String>,
        #[arg(long, default_value_t = 20)]
        limit: usize,
    },
    #[command(about = "Kill an owned process tree by pid")]
    Kill { pid: u32 },
    #[command(about = "Show the GitHub pull request for a worktree's branch (needs gh)")]
    Pr { worktree: Option<String> },
    #[command(subcommand, about = "The Linear issue that each worktree's branch names (read-only)")]
    Linear(LinearCmd),
    #[command(about = "Show provider allowance windows for Claude, Codex, and Pi")]
    Usage {
        #[arg(long, help = "Fetch fresh data instead of the daemon's last poll")]
        refresh: bool,
    },
    #[command(about = "List the open pull requests of other people in the GitHub repos of Tomo, the most urgent first (needs gh)")]
    Reviews {
        #[arg(long, help = "Ask GitHub now, not the list of the last minute")]
        refresh: bool,
    },
    #[command(about = "Make or update the worktree of a pull request in the review list")]
    ReviewOpen { repo: String, number: u64 },
    #[command(subcommand, about = "Configuration")]
    Config(ConfigCmd),
    #[command(subcommand, about = "Workflow hooks")]
    Hooks(HooksCmd),
    #[command(subcommand, about = "Repo-defined actions from .tomo.toml")]
    Action(ActionCmd),
    #[command(about = "Ports that processes in Tomo panes listen on")]
    Runtime { worktree: Option<String> },
    #[command(about = "What was used in Tomo, by whom, and what never was: local only")]
    Insights {
        #[command(subcommand)]
        cmd: Option<InsightsCmd>,
        #[arg(long, default_value_t = 7, global = true)]
        days: u64,
    },
    #[command(about = "History of meaningful events, newest first")]
    Activity {
        #[arg(long, default_value_t = 100)]
        limit: usize,
        #[arg(long, help = "Only events whose attention item is still open")]
        needs_me: bool,
        #[arg(long)]
        worktree: Option<String>,
    },
    #[command(about = "Ask a human to review or decide; `checkpoint resolve <id>` closes it", args_conflicts_with_subcommands = true)]
    Checkpoint {
        #[command(subcommand)]
        cmd: Option<CheckpointCmd>,
        message: Option<String>,
        #[arg(long, help = "Link to open when the checkpoint is picked up")]
        url: Option<String>,
        #[arg(long, help = "Short title; the message becomes the detail")]
        title: Option<String>,
        #[arg(long)]
        worktree: Option<String>,
        #[arg(long)]
        pane: Option<String>,
    },
}

#[derive(Subcommand)]
enum CheckpointCmd {
    #[command(about = "Mark a checkpoint or crash item as handled")]
    Resolve { id: String },
}

#[derive(Subcommand)]
enum ConfigCmd {
    #[command(about = "Validate config.toml and report problems")]
    Check,
}

#[derive(Subcommand)]
enum HooksCmd {
    #[command(about = "Show recent hook runs")]
    Log {
        #[arg(short = 'n', long, default_value_t = 20)]
        limit: usize,
    },
}

#[derive(Subcommand)]
enum SpaceCmd {
    #[command(about = "Open spaces: the ones with tabs. --all adds closed ones")]
    List {
        #[arg(long)]
        all: bool,
    },
    #[command(about = "Make a space and open it: a loose space at a folder (default: here), or with --project a new worktree")]
    New {
        folder: Option<PathBuf>,
        #[arg(long)]
        name: Option<String>,
        #[arg(long, help = "Make a worktree of this project instead of a loose space")]
        project: Option<String>,
        #[arg(long, help = "The branch of the new worktree")]
        branch: Option<String>,
        #[arg(long, help = "Start this agent in the first tab: claude, codex, pi, opencode")]
        agent: Option<String>,
        #[arg(long, help = "Make the space on this machine. The folder is a path there (default: home there)")]
        machine: Option<String>,
        #[arg(last = true, help = "The agent's first message, after --")]
        task: Vec<String>,
    },
    #[command(about = "Open a space: its tabs, or a first terminal")]
    Open { space: String },
    #[command(about = "End the tabs of a space. The space stays, to open again")]
    Close { space: String },
    #[command(about = "Resume an agent session that no tab runs, in a space at its folder. With no session, list them")]
    Import {
        #[arg(help = "The session id, or its start")]
        session: Option<String>,
        #[arg(long, help = "The sessions of this machine")]
        machine: Option<String>,
        #[arg(long, help = "List the sessions, newest first. A session filters the list by the start of its id")]
        list: bool,
        #[arg(long, help = "The most sessions to list (default 50)")]
        limit: Option<usize>,
        #[arg(long, help = "Only sessions with activity in the last DAYS days")]
        days: Option<u64>,
    },
}

#[derive(Subcommand)]
enum MachineCmd {
    #[command(about = "Machines and the state of the line to each")]
    List,
    #[command(about = "Add a machine. The target is what ssh takes, such as me@studio; a key login must work")]
    Add { name: String, target: String },
    #[command(about = "Remove a machine. Its daemon and its terminals stay alive there")]
    Remove { name: String },
    #[command(about = "Dial a machine now")]
    Dial { name: String },
    #[command(about = "Open a file or folder of the machine in the editor of this machine, in its remote mode")]
    Open {
        name: String,
        path: String,
        #[arg(long)]
        line: Option<u32>,
    },
    #[command(about = "Copy this tomo and tomod to the machine, and restart its daemon. Its terminals stay alive")]
    Update {
        name: String,
        #[arg(long, help = "A folder with tomo and tomod built for that machine, such as a Linux build")]
        from: Option<PathBuf>,
    },
}

#[derive(Subcommand)]
enum PortCmd {
    #[command(about = "Forward a port of a space on another machine to this Mac, and print the address here")]
    Forward {
        #[arg(value_parser = clap::value_parser!(u16).range(1..))]
        port: u16,
        #[arg(long, help = "The space: an id, a name, or a path (default: this space)")]
        space: Option<String>,
    },
    #[command(about = "The forwards of this Tomo")]
    List,
    #[command(about = "Stop the forward of a port")]
    Stop {
        #[arg(value_parser = clap::value_parser!(u16).range(1..))]
        port: u16,
        #[arg(long, help = "The space: an id, a name, or a path (default: this space)")]
        space: Option<String>,
    },
}

#[derive(Subcommand)]
enum InsightsCmd {
    #[command(about = "The newest events, newest first")]
    Events {
        #[arg(long, help = "Only events whose name matches this glob, such as 'menu.*'")]
        name: Option<String>,
        #[arg(long, default_value_t = 50)]
        limit: u32,
    },
    #[command(about = "A read-only SQL query over the events table: at_ms, name, source, props (JSON)")]
    Sql { query: String },
}

#[derive(Subcommand)]
enum ActionCmd {
    List { worktree: Option<String> },
    Run { action: String, worktree: Option<String> },
    Stop { action: String, worktree: Option<String> },
    Restart { action: String, worktree: Option<String> },
}

#[derive(Subcommand)]
enum DaemonCmd {
    Status,
    Start,
    #[command(about = "Stop the daemon. Panes keep running and the next daemon reattaches them")]
    Stop {
        #[arg(long, help = "End every pane as well")]
        kill_panes: bool,
    },
}

#[derive(Subcommand)]
enum RepoCmd {
    List,
    Add { path: PathBuf },
    Remove { repo: String },
    #[command(about = "Fetch the main worktree's upstream and fast-forward it when that is safe")]
    Sync { repo: String },
    Clone { url: String, dest: PathBuf },
}

#[derive(Subcommand)]
enum WorktreeCmd {
    List,
    #[command(about = "Show the worktree that contains the current directory")]
    Current,
    Refresh,
    Create {
        #[arg(long, help = "Repo id or path")]
        repo: String,
        #[arg(long, help = "Branch to check out; without it, branch_prefix plus the worktree name")]
        branch: Option<String>,
        #[arg(long, help = "Create the branch")]
        new: bool,
        #[arg(long, help = "Starting ref for a new branch")]
        from: Option<String>,
        #[arg(long)]
        path: Option<PathBuf>,
        #[arg(long, help = "Town slug to name the worktree directory (default: random)")]
        town: Option<String>,
    },
    #[command(about = "Open a worktree: make sure it has a terminal and focus it in the GUI")]
    Open {
        worktree: String,
    },
    #[command(about = "Stop its processes, remove build dirs, and remove the worktree; the branch stays")]
    Archive {
        worktree: String,
        #[arg(long, help = "Refuse when the tree has uncommitted changes")]
        no_checkpoint: bool,
        #[arg(long, help = "Throw away uncommitted changes instead of committing a checkpoint")]
        discard: bool,
    },
    #[command(about = "Re-create an archived worktree from its branch")]
    Restore {
        worktree: String,
    },
    #[command(subcommand)]
    Metadata(MetadataCmd),
}

#[derive(Subcommand)]
enum MetadataCmd {
    Get {
        worktree: Option<String>,
    },
    Set {
        worktree: Option<String>,
        #[arg(long)]
        name: Option<String>,
        #[arg(long, help = "Comma-separated tags; replaces the tag list")]
        tags: Option<String>,
        #[arg(long)]
        clear_name: bool,
        #[arg(long)]
        clear_tags: bool,
    },
}

#[derive(Subcommand)]
enum PaneCmd {
    List {
        #[arg(long)]
        worktree: Option<String>,
    },
    Create {
        #[arg(long)]
        worktree: Option<String>,
        #[arg(long)]
        cwd: Option<PathBuf>,
        #[arg(long)]
        tab: Option<String>,
        #[arg(long)]
        title: Option<String>,
        #[arg(last = true, help = "Command to run instead of a shell")]
        command: Vec<String>,
    },
    Split {
        pane: Option<String>,
        #[arg(long, help = "Split downward (alias: --vertical)")]
        down: bool,
        #[arg(long, hide = true)]
        vertical: bool,
        #[arg(long, help = "Split to the right (default)")]
        right: bool,
        #[arg(last = true)]
        command: Vec<String>,
    },
    #[command(about = "Swap two panes in the same tab")]
    Swap {
        pane_a: String,
        pane_b: String,
    },
    #[command(about = "Toggle zoom on a pane in the GUI")]
    Zoom {
        pane: Option<String>,
    },
    Focus {
        pane: Option<String>,
    },
    #[command(about = "What a pane shows, as plain text; --lines gives its recent output instead")]
    Read {
        pane: Option<String>,
        #[arg(long)]
        lines: Option<u32>,
    },
    Send {
        text: String,
        #[arg(long)]
        pane: Option<String>,
        #[arg(long, help = "Do not append a newline")]
        no_newline: bool,
    },
    Close {
        pane: Option<String>,
        #[arg(long)]
        force: bool,
    },
    Rename {
        title: String,
        #[arg(long)]
        pane: Option<String>,
    },
    #[command(about = "Kill every process under the pane's shell")]
    KillTree {
        pane: Option<String>,
    },
    #[command(about = "End the idle agent of the pane now; a key or `tomo pane wake` resumes its session")]
    Sleep {
        pane: Option<String>,
    },
    #[command(about = "Resume the sleeping agent of the pane")]
    Wake {
        pane: Option<String>,
    },
    #[command(about = "Keep the agent of the pane awake: it does not sleep after the idle period")]
    KeepAwake {
        pane: Option<String>,
        #[arg(long, help = "Let the agent sleep again")]
        off: bool,
    },
}

#[derive(Subcommand)]
enum TabCmd {
    List {
        worktree: Option<String>,
    },
    Create {
        worktree: Option<String>,
        #[arg(long)]
        title: Option<String>,
    },
    Rename {
        tab: String,
        title: String,
    },
    #[command(about = "Pin a tab: it moves before the unpinned tabs and shows as an icon")]
    Pin {
        tab: String,
    },
    Unpin {
        tab: String,
    },
    Close {
        tab: String,
        #[arg(long)]
        force: bool,
    },
    #[command(about = "Give every pane in the tab the same size")]
    Equalize {
        tab: Option<String>,
    },
    #[command(about = "Flip the split around the active pane")]
    Rotate {
        tab: Option<String>,
    },
}

#[derive(Subcommand)]
enum AgentCmd {
    List {
        #[arg(long)]
        worktree: Option<String>,
    },
    Spawn {
        #[arg(value_parser = ["claude", "codex", "pi", "opencode"])]
        agent: String,
        #[arg(long)]
        worktree: Option<String>,
        #[arg(long)]
        cwd: Option<PathBuf>,
        #[arg(long, help = "Split the current pane instead of opening a new one")]
        split: bool,
        #[arg(long, help = "Native session reference to resume")]
        resume: Option<String>,
        #[arg(last = true)]
        args: Vec<String>,
    },
}

#[derive(Subcommand)]
enum AttentionCmd {
    List,
    Next,
    Clear,
}

#[derive(Subcommand)]
enum LinearCmd {
    #[command(about = "Show the Linear issue of a worktree's branch")]
    Issue {
        worktree: Option<String>,
        #[arg(long, help = "Fetch fresh data instead of the daemon's last poll")]
        refresh: bool,
    },
    #[command(about = "Show every worktree that has a Linear issue")]
    List {
        #[arg(long, help = "Fetch fresh data instead of the daemon's last poll")]
        refresh: bool,
    },
    #[command(about = "Read a Linear personal API key on stdin and keep it in the Keychain")]
    Login,
    #[command(about = "Delete the Linear key from the Keychain")]
    Logout,
}

#[derive(Subcommand)]
enum TownsCmd {
    List {
        #[arg(long)]
        unlocked: bool,
    },
    Pick,
}

#[derive(Subcommand)]
enum IntegrationsCmd {
    Status,
    #[command(about = "Add Tomo hooks to Claude and Codex user settings and install the Pi extension")]
    Install,
}

fn worktree_ref(arg: Option<String>) -> Result<Value> {
    match arg.or_else(|| std::env::var("TOMO_WORKTREE_ID").ok()) {
        Some(a) if a == "." || a.contains('/') => Ok(json!({ "path": std::fs::canonicalize(&a).unwrap_or_else(|_| PathBuf::from(a)) })),
        Some(id) => Ok(json!({ "id": id })),
        None => Ok(json!({ "path": std::env::current_dir()? })),
    }
}

async fn resolve_worktree_id(c: &client::Client, arg: Option<String>) -> Result<String> {
    let r = worktree_ref(arg)?;
    if let Some(id) = r.get("id").and_then(Value::as_str) {
        return Ok(id.to_string());
    }
    let path: PathBuf = serde_json::from_value(r["path"].clone())?;
    let w: Worktree = c.call(Call::WorktreeResolve { path }).await?;
    Ok(w.id)
}

/// The words after `--` as one first message, which is how an agent takes a task.
fn first_message(words: &[String]) -> Vec<String> {
    let task = words.join(" ");
    if task.trim().is_empty() { vec![] } else { vec![task] }
}

const IMPORT_LIST_LIMIT: usize = 50;
const IMPORT_PICK_LIMIT: usize = 1000;

/// The sessions whose id starts with `start`, or all of them.
fn sessions_starting<'a>(found: &'a [ScannedSession], start: Option<&str>) -> Vec<&'a ScannedSession> {
    found.iter().filter(|s| start.is_none_or(|start| s.session_id.starts_with(start))).collect()
}

fn only_session<'a>(matching: &[&'a ScannedSession], start: &str) -> Result<&'a ScannedSession> {
    match matching {
        [one] => Ok(one),
        [] => Err(anyhow!("no session that Tomo can import starts with {start}; see tomo space import --list")),
        many => many.iter().find(|s| s.session_id == start).copied().ok_or_else(|| anyhow!("{} sessions start with {start}; give more of the id", many.len())),
    }
}

/// A space by its id, then by its name (any case), then by a path inside it.
async fn resolve_space_id(c: &client::Client, arg: String) -> Result<String> {
    let spaces: Vec<Worktree> = c.call(Call::WorktreeList).await?;
    if spaces.iter().any(|w| w.id == arg) {
        return Ok(arg);
    }
    let named: Vec<&Worktree> = spaces.iter().filter(|w| w.archived_at_ms.is_none() && w.name.eq_ignore_ascii_case(&arg)).collect();
    match named.as_slice() {
        [one] => Ok(one.id.clone()),
        [] => resolve_worktree_id(c, Some(arg)).await,
        many => Err(anyhow!("{} spaces are named {arg}; use an id: {}", many.len(), many.iter().map(|w| w.id.as_str()).collect::<Vec<_>>().join(", "))),
    }
}

async fn port_space(c: &client::Client, space: Option<String>) -> Result<String> {
    match space {
        Some(space) => resolve_space_id(c, space).await,
        None => resolve_worktree_id(c, None).await,
    }
}

async fn tab_ref(c: &client::Client, arg: Option<String>) -> Result<String> {
    if let Some(t) = arg.or_else(|| std::env::var("TOMO_TAB_ID").ok()) {
        return Ok(t);
    }
    let pane = pane_ref(None)?;
    let panes: Vec<Pane> = c.call(Call::PaneList { worktree_id: None }).await?;
    panes.into_iter().find(|p| p.id == pane).map(|p| p.tab_id).ok_or_else(|| anyhow!("pane {pane} not found"))
}

fn pane_ref(arg: Option<String>) -> Result<String> {
    arg.or_else(|| std::env::var("TOMO_PANE_ID").ok()).ok_or_else(|| anyhow!("pane id required (or run inside a Tomo terminal)"))
}

async fn resolve_repo_id(c: &client::Client, arg: &str) -> Result<String> {
    let repos: Vec<Repo> = c.call(Call::RepoList).await?;
    let canon = std::fs::canonicalize(arg).ok();
    repos
        .iter()
        .find(|r| r.id == arg || r.name == arg || Some(&r.path) == canon.as_ref())
        .map(|r| r.id.clone())
        .ok_or_else(|| anyhow!("repo {arg} not known; add it with `tomo repo add <path>`"))
}

/// The SSH options of `tomo machine update`. They share the connection of the line of the daemon, when it has one.
/// A master that an update starts serves the next line too, so it gets the keepalives of the line.
fn ssh_options(target: &str) -> Vec<String> {
    let data_dir = client::data_dir();
    let made = std::fs::DirBuilder::new().recursive(true).mode(0o700).create(data_dir.join("ssh"));
    let shared = made.map(|()| ssh_share_options(&data_dir, target)).unwrap_or_default();
    let own = ["BatchMode=yes", "ServerAliveInterval=15", "ServerAliveCountMax=3"].into_iter().flat_map(|o| ["-o".to_string(), o.to_string()]);
    own.chain(shared).collect()
}

fn ssh_out(target: &str, command: &str) -> Result<String> {
    let out = std::process::Command::new("ssh").args(ssh_options(target)).args([target, command]).output().context("run ssh")?;
    if !out.status.success() {
        anyhow::bail!("ssh {target}: {}", String::from_utf8_lossy(&out.stderr).trim());
    }
    Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
}

/// With `from`, the binaries come from that folder and the check is that they run there (`tomo.new --version`).
fn update_machine(target: &str, from: Option<&std::path::Path>) -> Result<String> {
    if from.is_none() {
        let here = std::process::Command::new("uname").arg("-sm").output().context("run uname")?;
        let here = String::from_utf8_lossy(&here.stdout).trim().to_string();
        let there = ssh_out(target, "uname -sm")?;
        if here != there {
            anyhow::bail!("{target} is {there} and this machine is {here}; give a build for it with --from");
        }
    }
    let dir = ssh_out(target, &remote_tomo_command(r#"dirname "$T""#))?.lines().last().unwrap_or_default().trim().to_string();
    if !dir.starts_with('/') {
        anyhow::bail!("{target} gave no folder for tomo: {dir:?}");
    }
    ssh_out(target, &format!("mkdir -p '{dir}'"))?;
    let (tomo, tomod) = match from {
        Some(dir) => (dir.join("tomo"), dir.join("tomod")),
        None => (std::env::current_exe()?, client::daemon_binary()),
    };
    for (bin, name) in [(&tomo, "tomo"), (&tomod, "tomod")] {
        let status = std::process::Command::new("scp").arg("-q").args(ssh_options(target)).arg(bin).arg(format!("{target}:{dir}/{name}.new")).status().context("run scp")?;
        if !status.success() {
            anyhow::bail!("copy {name} to {target} failed");
        }
    }
    ssh_out(target, &format!("cd '{dir}' && ./tomo.new --version >/dev/null && mv -f tomod.new tomod && mv -f tomo.new tomo"))?;
    ssh_out(target, &format!("'{dir}/tomo' --version"))
}

#[tokio::main]
async fn main() {
    if let Err(e) = run().await {
        eprintln!("tomo: {e:#}");
        std::process::exit(1);
    }
}

async fn run() -> Result<()> {
    let cli = Cli::parse();
    let json = cli.json;
    match cli.command {
        Cmd::Hook { agent } => return hook(&agent).await,
        Cmd::Daemon(DaemonCmd::Status) => {
            return match client::Client::connect().await {
                Ok(c) => {
                    let s: Status = c.call(Call::Status).await?;
                    print::status(&s, json);
                    Ok(())
                }
                Err(_) => {
                    if json {
                        println!("{}", json!({ "running": false, "socket": client::socket_path() }));
                    } else {
                        println!("tomod is not running ({})", client::socket_path().display());
                    }
                    std::process::exit(3);
                }
            }
        }
        Cmd::Skill => {
            print!("{SKILL}");
            return Ok(());
        }
        Cmd::Connect => match client::pump_stdio().await? {},
        Cmd::Daemon(DaemonCmd::Start) => {
            let c = client::Client::connect_or_start().await?;
            let s: Status = c.call(Call::Status).await?;
            print::status(&s, json);
            return Ok(());
        }
        Cmd::Daemon(DaemonCmd::Stop { kill_panes }) => {
            return match client::Client::connect().await {
                Ok(c) => {
                    let _: Value = c.call(if kill_panes { Call::DaemonStopKillPanes } else { Call::DaemonStop }).await?;
                    if !json {
                        println!("tomod stopping");
                    }
                    Ok(())
                }
                Err(_) => {
                    if !json {
                        println!("tomod is not running");
                    }
                    Ok(())
                }
            }
        }
        _ => {}
    }

    let c = client::Client::connect_or_start().await?;
    match cli.command {
        Cmd::Status => {
            let s: Status = c.call(Call::Status).await?;
            print::status(&s, json);
        }
        Cmd::Repo(RepoCmd::List) => {
            let repos: Vec<Repo> = c.call(Call::RepoList).await?;
            print::repos(&repos, json);
        }
        Cmd::Repo(RepoCmd::Add { path }) => {
            let r: Repo = c.call(Call::RepoAdd { path: std::fs::canonicalize(&path).unwrap_or(path) }).await?;
            print::repos(&[r], json);
        }
        Cmd::Repo(RepoCmd::Sync { repo }) => {
            let id = resolve_repo_id(&c, &repo).await?;
            let r: MainSync = c.call(Call::RepoSync { repo_id: id }).await?;
            print::main_sync(&r, json);
        }
        Cmd::Repo(RepoCmd::Remove { repo }) => {
            let id = resolve_repo_id(&c, &repo).await?;
            let _: Value = c.call(Call::RepoRemove { repo_id: id }).await?;
        }
        Cmd::Repo(RepoCmd::Clone { url, dest }) => {
            let r: Repo = c.call(Call::RepoClone { url, dest }).await?;
            print::repos(&[r], json);
        }
        Cmd::Worktree(WorktreeCmd::List) => {
            let ws: Vec<Worktree> = c.call(Call::WorktreeList).await?;
            let repos: Vec<Repo> = c.call(Call::RepoList).await?;
            let agents: Vec<AgentPresence> = c.call(Call::AgentList { worktree_id: None }).await?;
            print::worktrees(&ws, &repos, &agents, json);
        }
        Cmd::Worktree(WorktreeCmd::Refresh) => {
            let ws: Vec<Worktree> = c.call(Call::WorktreeRefresh).await?;
            let repos: Vec<Repo> = c.call(Call::RepoList).await?;
            print::worktrees(&ws, &repos, &[], json);
        }
        Cmd::Worktree(WorktreeCmd::Current) => {
            let id = resolve_worktree_id(&c, None).await?;
            let ws: Vec<Worktree> = c.call(Call::WorktreeList).await?;
            let repos: Vec<Repo> = c.call(Call::RepoList).await?;
            let w = ws.into_iter().find(|w| w.id == id).ok_or_else(|| anyhow!("worktree vanished"))?;
            print::worktrees(&[w], &repos, &[], json);
        }
        Cmd::Space(SpaceCmd::List { all }) => {
            let spaces: Vec<Worktree> = c.call(Call::WorktreeList).await?;
            let repos: Vec<Repo> = c.call(Call::RepoList).await?;
            let shown: Vec<Worktree> =
                spaces.into_iter().filter(|w| w.archived_at_ms.is_none() && (all || w.tab_count > 0)).collect();
            print::spaces(&shown, &repos, json);
        }
        Cmd::Space(SpaceCmd::New { folder, name, project, branch, agent, machine, task }) => {
            let space: Worktree = match project {
                Some(project) => {
                    let repo_id = resolve_repo_id(&c, &project).await?;
                    let spec = WorktreeCreate { repo_id, branch: branch.unwrap_or_default(), new_branch: true, start_ref: None, path: None, name_hint: name, metadata: None };
                    c.call(Call::WorktreeCreate(spec)).await?
                }
                None => match machine {
                    Some(machine) => c.call(Call::OnMachine { machine, call: Box::new(Call::SpaceCreate { name, folder }) }).await?,
                    None => {
                        let folder = folder.map(Ok).unwrap_or_else(std::env::current_dir)?;
                        let folder = std::fs::canonicalize(&folder).unwrap_or(folder);
                        c.call(Call::SpaceCreate { name, folder: Some(folder) }).await?
                    }
                },
            };
            match agent {
                Some(agent) => {
                    let kind: AgentKind = agent.parse().map_err(|e: String| anyhow!(e))?;
                    let spawn = AgentSpawn { kind, worktree_id: Some(space.id.clone()), cwd: None, tab_id: None, split_from: None, resume: None, new_tab: true, extra_args: first_message(&task) };
                    let _: SpawnResult = c.call(Call::AgentSpawn(spawn)).await?;
                }
                None => {
                    let _: Value = c.call(Call::WorktreeOpen { worktree_id: space.id.clone() }).await?;
                }
            }
            let repos: Vec<Repo> = c.call(Call::RepoList).await?;
            let opened: Vec<Worktree> = c.call(Call::WorktreeList).await?;
            print::spaces(&opened.into_iter().filter(|w| w.id == space.id).collect::<Vec<_>>(), &repos, json);
        }
        Cmd::Machine(MachineCmd::List) => {
            let machines: Vec<Machine> = c.call(Call::MachineList).await?;
            print::machines(&machines, json);
        }
        Cmd::Machine(MachineCmd::Add { name, target }) => {
            let m: Machine = c.call(Call::MachineAdd { name, target }).await?;
            print::machines(&[m], json);
        }
        Cmd::Machine(MachineCmd::Remove { name }) => {
            let _: Value = c.call(Call::MachineRemove { name }).await?;
            let machines: Vec<Machine> = c.call(Call::MachineList).await?;
            print::machines(&machines, json);
        }
        Cmd::Machine(MachineCmd::Open { name, path, line }) => {
            let v: Value = c.call(Call::OpenOnMachine { machine: name, path, line }).await?;
            print::value(&v, json);
        }
        Cmd::Machine(MachineCmd::Dial { name }) => {
            let _: Value = c.call(Call::MachineDial { name }).await?;
            let machines: Vec<Machine> = c.call(Call::MachineList).await?;
            print::machines(&machines, json);
        }
        Cmd::Machine(MachineCmd::Update { name, from }) => {
            let machines: Vec<Machine> = c.call(Call::MachineList).await?;
            let m = machines.iter().find(|m| m.name == name).ok_or_else(|| anyhow!("no machine named {name}"))?;
            let version = update_machine(&m.target, from.as_deref())?;
            let stopped: Result<Value> = c.call(Call::OnMachine { machine: name.clone(), call: Box::new(Call::DaemonStop) }).await;
            if stopped.is_err() {
                let _: Value = c.call(Call::MachineDial { name: name.clone() }).await?;
            }
            print::machine_updated(&name, &version, json);
        }
        Cmd::Port(PortCmd::Forward { port, space }) => {
            let worktree_id = port_space(&c, space).await?;
            let forwarded: PortForwarded = c.call(Call::PortForward { worktree_id, port }).await?;
            print::port_forwarded(&forwarded, port, json);
        }
        Cmd::Port(PortCmd::List) => {
            let forwards: Vec<PortForward> = c.call(Call::PortList).await?;
            print::ports(&forwards, json);
        }
        Cmd::Port(PortCmd::Stop { port, space }) => {
            let worktree_id = port_space(&c, space).await?;
            let _: Value = c.call(Call::PortUnforward { worktree_id, port }).await?;
        }
        Cmd::Space(SpaceCmd::Open { space }) => {
            let id = resolve_space_id(&c, space).await?;
            let v: Value = c.call(Call::WorktreeOpen { worktree_id: id }).await?;
            print::value(&v, json);
        }
        Cmd::Space(SpaceCmd::Import { session, machine, list, limit, days }) => {
            let on = |call: Call| match &machine {
                Some(m) => Call::OnMachine { machine: m.clone(), call: Box::new(call) },
                None => call,
            };
            let picking = session.is_some() && !list;
            let limit = limit.unwrap_or(if picking { IMPORT_PICK_LIMIT } else { IMPORT_LIST_LIMIT });
            let since_ms = days.map(|d| now_ms().saturating_sub(d.saturating_mul(86_400_000)));
            let found: Vec<ScannedSession> = c.call(on(Call::SessionScan { limit: Some(limit), since_ms })).await?;
            let matching = sessions_starting(&found, session.as_deref());
            match (picking, session) {
                (true, Some(start)) => {
                    let one = only_session(&matching, &start)?;
                    let call = Call::SpaceImport { kind: one.kind, session_id: one.session_id.clone(), folder: one.folder.clone() };
                    let done: SpaceImported = c.call(on(call)).await?;
                    print::imported(&done, json);
                }
                _ => print::scanned_sessions(&matching, json),
            }
        }
        Cmd::Space(SpaceCmd::Close { space }) => {
            let id = resolve_space_id(&c, space).await?;
            let _: Value = c.call(Call::SpaceClose { worktree_id: id }).await?;
        }
        Cmd::Worktree(WorktreeCmd::Create { repo, branch, new, from, path, town }) => {
            let repo_id = resolve_repo_id(&c, &repo).await?;
            let w: Worktree = c
                .call(Call::WorktreeCreate(WorktreeCreate {
                    repo_id,
                    branch: branch.unwrap_or_default(),
                    new_branch: new,
                    start_ref: from,
                    path,
                    name_hint: town,
                    metadata: None,
                }))
                .await?;
            let repos: Vec<Repo> = c.call(Call::RepoList).await?;
            print::worktrees(&[w], &repos, &[], json);
        }
        Cmd::Worktree(WorktreeCmd::Open { worktree }) => {
            let id = resolve_worktree_id(&c, Some(worktree)).await?;
            let v: Value = c.call(Call::WorktreeOpen { worktree_id: id }).await?;
            if let Some(pane) =
                v["tabs"].as_array().and_then(|t| t.iter().find(|t| t["is_active"] == true).or(t.first())).and_then(|t| t["active_pane_id"].as_str())
            {
                let _: Value = c.call(Call::PaneFocus { pane_id: pane.to_string() }).await?;
            }
            print::value(&v, json);
        }
        Cmd::Worktree(WorktreeCmd::Archive { worktree, no_checkpoint, discard }) => {
            let id = resolve_worktree_id(&c, Some(worktree)).await?;
            let checkpoint = if discard {
                CheckpointMode::Discard
            } else if no_checkpoint {
                CheckpointMode::RequireClean
            } else {
                CheckpointMode::Checkpoint
            };
            let r: ArchiveResult = c.call(Call::WorktreeArchive { worktree_id: id, checkpoint }).await?;
            print::archive_result(&r, json);
        }
        Cmd::Action(ActionCmd::List { worktree }) => {
            let id = resolve_worktree_id(&c, worktree).await?;
            let set: ActionSet = c.call(Call::ActionList { worktree_id: id }).await?;
            print::actions(&set, json);
        }
        Cmd::Action(ActionCmd::Run { action, worktree }) => {
            let id = resolve_worktree_id(&c, worktree).await?;
            let r: ActionRunResult = c.call(Call::ActionRun { worktree_id: id, action_id: action }).await?;
            print::action_run(&r, json);
        }
        Cmd::Action(ActionCmd::Restart { action, worktree }) => {
            let id = resolve_worktree_id(&c, worktree).await?;
            let r: ActionRunResult = c.call(Call::ActionRestart { worktree_id: id, action_id: action }).await?;
            print::action_run(&r, json);
        }
        Cmd::Action(ActionCmd::Stop { action, worktree }) => {
            let id = resolve_worktree_id(&c, worktree).await?;
            let _: Value = c.call(Call::ActionStop { worktree_id: id, action_id: action }).await?;
        }
        Cmd::Worktree(WorktreeCmd::Restore { worktree }) => {
            let id = resolve_worktree_id(&c, Some(worktree)).await?;
            let w: Worktree = c.call(Call::WorktreeRestore { worktree_id: id }).await?;
            let repos: Vec<Repo> = c.call(Call::RepoList).await?;
            print::worktrees(&[w], &repos, &[], json);
        }
        Cmd::Sessions { worktree, limit } => {
            let id = resolve_worktree_id(&c, worktree).await?;
            let list: Vec<AgentSession> = c.call(Call::SessionList { worktree_id: id, limit: Some(limit) }).await?;
            print::sessions(&list, json);
        }
        Cmd::Towns(TownsCmd::List { unlocked }) => {
            let v: Value = c.call(Call::TownList).await?;
            let towns: Vec<Town> = serde_json::from_value(v["towns"].clone())?;
            let unlocks: Vec<TownUnlock> = serde_json::from_value(v["unlocks"].clone())?;
            print::towns(&towns, &unlocks, unlocked, json);
        }
        Cmd::Towns(TownsCmd::Pick) => {
            let t: Town = c.call(Call::TownPick).await?;
            print::towns(&[t], &[], false, json);
        }
        Cmd::Worktree(WorktreeCmd::Metadata(MetadataCmd::Get { worktree })) => {
            let id = resolve_worktree_id(&c, worktree).await?;
            let m: WorktreeMetadata = c.call(Call::MetadataGet { worktree_id: id }).await?;
            print::metadata(&m, json);
        }
        Cmd::Worktree(WorktreeCmd::Metadata(MetadataCmd::Set { worktree, name, tags, clear_name, clear_tags })) => {
            let id = resolve_worktree_id(&c, worktree).await?;
            let patch = MetadataPatch {
                display_name: if clear_name { Some(None) } else { name.map(Some) },
                tags: if clear_tags { Some(vec![]) } else { tags.map(|t| t.split(',').map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).collect()) },
                ..MetadataPatch::default()
            };
            let m: WorktreeMetadata = c.call(Call::MetadataSet { worktree_id: id, patch }).await?;
            print::metadata(&m, json);
        }
        Cmd::Pane(PaneCmd::List { worktree }) => {
            let worktree_id = match worktree {
                Some(w) => Some(resolve_worktree_id(&c, Some(w)).await?),
                None => None,
            };
            let panes: Vec<Pane> = c.call(Call::PaneList { worktree_id }).await?;
            print::panes(&panes, json);
        }
        Cmd::Pane(PaneCmd::Create { worktree, cwd, tab, title, command }) => {
            let worktree_id = match (&worktree, &cwd) {
                (None, None) => Some(resolve_worktree_id(&c, None).await?),
                (Some(w), _) => Some(resolve_worktree_id(&c, Some(w.clone())).await?),
                (None, Some(_)) => None,
            };
            let cwd = cwd.map(|p| std::fs::canonicalize(&p).unwrap_or(p));
            let v: Value =
                c.call(Call::PaneCreate(PaneCreate { worktree_id, tab_id: tab, cwd, command: (!command.is_empty()).then_some(command), title })).await?;
            print::pane_result(&v, json);
        }
        Cmd::Pane(PaneCmd::Split { pane, down, vertical, right: _, command }) => {
            let v: Value = c
                .call(Call::PaneSplit {
                    pane_id: pane_ref(pane)?,
                    direction: if down || vertical { SplitDirection::Vertical } else { SplitDirection::Horizontal },
                    command: (!command.is_empty()).then_some(command),
                })
                .await?;
            print::pane_result(&v, json);
        }
        Cmd::Pane(PaneCmd::Focus { pane }) => {
            let _: Value = c.call(Call::PaneFocus { pane_id: pane_ref(pane)? }).await?;
        }
        Cmd::Pane(PaneCmd::Read { pane, lines }) => {
            let pane_id = pane_ref(pane)?;
            let rows: Vec<String> = match lines {
                Some(lines) => c.call(Call::PaneTail { pane_id, lines: Some(lines) }).await?,
                None => c.call(Call::PaneScreen { pane_id }).await?,
            };
            print::lines(&rows, json);
        }
        Cmd::Pane(PaneCmd::Send { text, pane, no_newline }) => {
            let data = typed(text, no_newline);
            let _: Value = c.call(Call::PaneSend { pane_id: pane_ref(pane)?, data_base64: base64::engine::general_purpose::STANDARD.encode(data) }).await?;
        }
        Cmd::Pane(PaneCmd::Close { pane, force }) => {
            let _: Value = c.call(Call::PaneClose { pane_id: pane_ref(pane)?, force }).await?;
        }
        Cmd::Pane(PaneCmd::Rename { title, pane }) => {
            let _: Value = c.call(Call::PaneRename { pane_id: pane_ref(pane)?, title: Some(title) }).await?;
        }
        Cmd::Pane(PaneCmd::Swap { pane_a, pane_b }) => {
            let _: Value = c.call(Call::PaneSwap { pane_a, pane_b }).await?;
        }
        Cmd::Pane(PaneCmd::Zoom { pane }) => {
            let _: Value = c.call(Call::PaneZoom { pane_id: Some(pane_ref(pane)?), tab_id: None }).await?;
        }
        Cmd::Pane(PaneCmd::KillTree { pane }) => {
            let _: Value = c.call(Call::PaneKillTree { pane_id: pane_ref(pane)? }).await?;
        }
        Cmd::Pane(PaneCmd::Sleep { pane }) => {
            let _: Value = c.call(Call::PaneSleep { pane_id: pane_ref(pane)? }).await?;
        }
        Cmd::Pane(PaneCmd::Wake { pane }) => {
            let _: Value = c.call(Call::PaneWake { pane_id: pane_ref(pane)? }).await?;
        }
        Cmd::Pane(PaneCmd::KeepAwake { pane, off }) => {
            let _: Value = c.call(Call::PaneKeepAwake { pane_id: pane_ref(pane)?, keep: !off }).await?;
        }
        Cmd::Tab(TabCmd::List { worktree }) => {
            let id = resolve_worktree_id(&c, worktree).await?;
            let v: Value = c.call(Call::WorktreeOpen { worktree_id: id }).await?;
            print::value(&v["tabs"], json);
        }
        Cmd::Tab(TabCmd::Create { worktree, title }) => {
            let id = resolve_worktree_id(&c, worktree).await?;
            let t: Tab = c.call(Call::TabCreate { worktree_id: id, title }).await?;
            print::value(&serde_json::to_value(t)?, json);
        }
        Cmd::Tab(TabCmd::Rename { tab, title }) => {
            let _: Value = c.call(Call::TabRename { tab_id: tab, title }).await?;
        }
        Cmd::Tab(TabCmd::Pin { tab }) => {
            let _: Value = c.call(Call::TabPin { tab_id: tab, pinned: true }).await?;
        }
        Cmd::Tab(TabCmd::Unpin { tab }) => {
            let _: Value = c.call(Call::TabPin { tab_id: tab, pinned: false }).await?;
        }
        Cmd::Tab(TabCmd::Close { tab, force }) => {
            let _: Value = c.call(Call::TabClose { tab_id: tab, force }).await?;
        }
        Cmd::Tab(TabCmd::Equalize { tab }) => {
            let tab_id = tab_ref(&c, tab).await?;
            let _: Value = c.call(Call::LayoutEqualize { tab_id }).await?;
        }
        Cmd::Tab(TabCmd::Rotate { tab }) => {
            let tab_id = tab_ref(&c, tab).await?;
            let _: Value = c.call(Call::LayoutRotate { tab_id, split_id: None }).await?;
        }
        Cmd::Agent(AgentCmd::List { worktree }) => {
            let worktree_id = match worktree {
                Some(w) => Some(resolve_worktree_id(&c, Some(w)).await?),
                None => None,
            };
            let agents: Vec<AgentPresence> = c.call(Call::AgentList { worktree_id }).await?;
            print::agents(&agents, json);
        }
        Cmd::Agent(AgentCmd::Spawn { agent, worktree, cwd, split, resume, args }) => {
            let kind: AgentKind = agent.parse().map_err(|e: String| anyhow!(e))?;
            let split_from = if split { Some(pane_ref(None)?) } else { None };
            let cwd = cwd.map(|p| std::fs::canonicalize(&p).unwrap_or(p));
            let worktree_id = match (&worktree, &cwd, &split_from) {
                (Some(w), _, _) => Some(resolve_worktree_id(&c, Some(w.clone())).await?),
                (None, None, None) => Some(resolve_worktree_id(&c, None).await?),
                _ => None,
            };
            let r: SpawnResult =
                c.call(Call::AgentSpawn(AgentSpawn { kind, worktree_id, cwd, tab_id: None, split_from, resume, new_tab: false, extra_args: args })).await?;
            print::spawn(&r, json);
        }
        Cmd::Ps { worktree } => {
            let worktree_id = match worktree {
                Some(w) => Some(resolve_worktree_id(&c, Some(w)).await?),
                None => None,
            };
            let procs: Vec<ProcessInfo> = c.call(Call::Ps { worktree_id }).await?;
            let ws: Vec<Worktree> = c.call(Call::WorktreeList).await?;
            print::ps(&procs, &ws, json);
        }
        Cmd::Message { to, text } => {
            let v: Value = c.call(Call::MessageSend { to: to.clone(), text }).await?;
            print::message_sent(&to, &v, json);
        }
        Cmd::Notify { message, level, worktree } => {
            let pane_id = std::env::var("TOMO_PANE_ID").ok();
            let worktree_id = match (worktree, &pane_id) {
                (Some(w), _) => Some(resolve_worktree_id(&c, Some(w)).await?),
                (None, Some(_)) => None,
                (None, None) => Some(resolve_worktree_id(&c, None).await?),
            };
            let level = if level == "info" { AttentionLevel::Info } else { AttentionLevel::Attention };
            let _: Value = c.call(Call::Notify { pane_id, worktree_id, level, message }).await?;
        }
        Cmd::Attention(AttentionCmd::List) => {
            let items: Vec<AttentionItem> = c.call(Call::AttentionList).await?;
            print::attention(&items, json);
        }
        Cmd::Attention(AttentionCmd::Next) => {
            let item: Option<AttentionItem> = c.call(Call::AttentionNext).await?;
            match item {
                Some(item) => {
                    if let Some(p) = &item.pane_id {
                        let _: Value = c.call(Call::PaneFocus { pane_id: p.clone() }).await?;
                    }
                    let _: Value = c.call(Call::AttentionView { id: item.id.clone() }).await?;
                    print::attention_item(&item, json);
                }
                None => {
                    if json {
                        println!("null");
                    } else {
                        println!("nothing needs attention");
                    }
                }
            }
        }
        Cmd::Attention(AttentionCmd::Clear) => {
            let _: Value = c.call(Call::AttentionClear).await?;
        }
        Cmd::Integrations(IntegrationsCmd::Status) => {
            let s: Vec<IntegrationStatus> = c.call(Call::IntegrationsStatus).await?;
            print::integration_status(&s, json);
        }
        Cmd::Config(ConfigCmd::Check) => {
            let issues: Vec<ConfigIssue> = c.call(Call::ConfigCheck).await?;
            print::config_issues(&issues, json);
            if issues.iter().any(|i| i.level == IssueLevel::Error) {
                std::process::exit(2);
            }
        }
        Cmd::Hooks(HooksCmd::Log { limit }) => {
            let runs: Vec<HookRun> = c.call(Call::HookLog { limit: Some(limit) }).await?;
            print::hook_runs(&runs, json);
        }
        Cmd::Integrations(IntegrationsCmd::Install) => {
            let i: Integrations = c.call(Call::IntegrationsInstall).await?;
            print::integrations(&i, json);
        }
        Cmd::Pr { worktree } => {
            let id = resolve_worktree_id(&c, worktree).await?;
            let r: PrStatusResult = c.call(Call::PrStatus { worktree_id: id }).await?;
            print::pr(&r, json);
        }
        Cmd::Linear(LinearCmd::Issue { worktree, refresh }) => {
            let id = resolve_worktree_id(&c, worktree).await?;
            let status: LinearStatus = c.call(Call::LinearGet { refresh }).await?;
            print::linear_issue(&status, &id, json);
        }
        Cmd::Linear(LinearCmd::List { refresh }) => {
            let status: LinearStatus = c.call(Call::LinearGet { refresh }).await?;
            print::linear_list(&status, json);
        }
        Cmd::Linear(LinearCmd::Login) => {
            let mut key = String::new();
            std::io::Read::read_to_string(&mut std::io::stdin(), &mut key).context("read the key on stdin")?;
            let viewer: LinearViewer = c.call(Call::LinearLogin { key }).await?;
            print::linear_viewer(&viewer, json);
        }
        Cmd::Linear(LinearCmd::Logout) => {
            let status: LinearStatus = c.call(Call::LinearLogout).await?;
            print::linear_list(&status, json);
        }
        Cmd::Usage { refresh } => {
            let list: Vec<UsageSnapshot> = c.call(Call::UsageGet { refresh }).await?;
            print::usage(&list, json);
        }
        Cmd::Reviews { refresh } => {
            let list: ReviewList = c.call(Call::ReviewList { refresh }).await?;
            print::reviews(&list, json);
        }
        Cmd::ReviewOpen { repo, number } => {
            let repo_id = resolve_repo_id(&c, &repo).await?;
            let opened: ReviewOpened = c.call(Call::ReviewOpen { repo_id, number }).await?;
            print::review_opened(&opened, json);
        }
        Cmd::Kill { pid } => {
            let _: Value = c.call(Call::ProcessKillTree { pid }).await?;
        }
        Cmd::Runtime { worktree } => {
            let worktree_id = match worktree.or_else(|| std::env::var("TOMO_WORKTREE_ID").ok()) {
                Some(w) => Some(resolve_worktree_id(&c, Some(w)).await?),
                None => None,
            };
            let list: Vec<RuntimeEndpoint> = c.call(Call::RuntimeList { worktree_id }).await?;
            print::runtime(&list, json);
        }
        Cmd::Insights { cmd, days } => {
            let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0);
            let since_ms = now.saturating_sub(days.saturating_mul(24 * 3600 * 1000));
            match cmd {
                None => {
                    let report: InsightsReport = c.call(Call::InsightsReport { since_ms }).await?;
                    print::insights(&report, days, json);
                }
                Some(InsightsCmd::Events { name, limit }) => {
                    let events: Vec<InsightEvent> = c.call(Call::InsightsEvents { since_ms, name, limit: Some(limit) }).await?;
                    print::insight_events(&events, json);
                }
                Some(InsightsCmd::Sql { query }) => {
                    let table: InsightsTable = c.call(Call::InsightsSql { sql: query }).await?;
                    print::insights_table(&table, json);
                }
            }
        }
        Cmd::Activity { limit, needs_me, worktree } => {
            let worktree_id = match worktree {
                Some(w) => Some(resolve_worktree_id(&c, Some(w)).await?),
                None => None,
            };
            let list: Vec<ActivityEvent> = c.call(Call::ActivityList(ActivityQuery { limit: Some(limit), before_ms: None, worktree_id, needs_me })).await?;
            print::activity(&list, json);
        }
        Cmd::Checkpoint { cmd: Some(CheckpointCmd::Resolve { id }), .. } => {
            let item: AttentionItem = c.call(Call::CheckpointResolve { id }).await?;
            print::attention_item(&item, json);
        }
        Cmd::Checkpoint { cmd: None, message, url, title, worktree, pane } => {
            let message = message.ok_or_else(|| anyhow!("message required: tomo checkpoint \"<message>\""))?;
            let pane_id = pane.or_else(|| std::env::var("TOMO_PANE_ID").ok());
            let worktree_id = match (worktree.or_else(|| std::env::var("TOMO_WORKTREE_ID").ok()), &pane_id) {
                (Some(w), _) => Some(resolve_worktree_id(&c, Some(w)).await?),
                (None, Some(_)) => None,
                (None, None) => Some(resolve_worktree_id(&c, None).await?),
            };
            let item: AttentionItem = c.call(Call::CheckpointCreate(CheckpointSpec { message, url, title, worktree_id, pane_id })).await?;
            print::attention_item(&item, json);
        }
        Cmd::Hook { .. } | Cmd::Daemon(_) | Cmd::Skill | Cmd::Connect => unreachable!(),
    }
    Ok(())
}

async fn hook(agent: &str) -> Result<()> {
    let Ok(pane_id) = std::env::var("TOMO_PANE_ID") else { return Ok(()) };
    let kind: AgentKind = agent.parse().map_err(|e: String| anyhow!(e))?;
    if std::io::IsTerminal::is_terminal(&std::io::stdin()) {
        return Ok(());
    }
    let mut input = String::new();
    std::io::Read::read_to_string(&mut std::io::stdin(), &mut input).context("read hook payload")?;
    let payload: Value = serde_json::from_str(input.trim()).unwrap_or(Value::Null);
    if payload.is_null() {
        return Ok(());
    }
    let at_ms = now_ms();
    let Ok(c) = client::Client::connect().await else {
        spool_hook(kind, &pane_id, &payload, at_ms);
        return Ok(());
    };
    let _: Value = c.call(Call::AgentHook { kind, pane_id, payload, at_ms }).await.unwrap_or(Value::Null);
    Ok(())
}

/// Keeps a hook event for the daemon to replay when it starts, so a turn that ends during a restart still ends.
/// A hook must never fail its agent, so every error here is ignored.
fn spool_hook(kind: AgentKind, pane_id: &str, payload: &Value, at_ms: u64) {
    use std::io::Write;
    let path = client::data_dir().join(HOOK_SPOOL);
    if std::fs::metadata(&path).is_ok_and(|m| m.len() >= HOOK_SPOOL_MAX_BYTES) {
        return;
    }
    let line = format!("{}\n", hook_spool_line(kind, pane_id, payload, at_ms));
    if let Ok(mut file) = std::fs::OpenOptions::new().create(true).append(true).open(&path) {
        let _ = file.write_all(line.as_bytes());
    }
}

const SKILL: &str = include_str!("../SKILL.md");

/// The bytes that `pane send` types. Enter is CR: a raw-mode agent reads LF as a new line, not as submit.
fn typed(text: String, no_newline: bool) -> String {
    if no_newline {
        text
    } else {
        format!("{text}\r")
    }
}

#[cfg(test)]
mod send_tests {
    use super::{typed, Cli, SKILL};
    use clap::CommandFactory;

    #[test]
    fn the_manual_names_every_command() {
        let missing: Vec<String> = Cli::command()
            .get_subcommands()
            .map(|c| c.get_name().to_string())
            .filter(|name| name != "help" && !SKILL.contains(&format!("`tomo {name}")))
            .collect();
        assert!(missing.is_empty(), "SKILL.md does not name: {missing:?}");
    }

    #[test]
    fn a_forward_refuses_port_0() {
        use clap::Parser;
        assert!(Cli::try_parse_from(["tomo", "port", "forward", "0"]).is_err());
        assert!(Cli::try_parse_from(["tomo", "port", "stop", "0"]).is_err());
        assert!(Cli::try_parse_from(["tomo", "port", "forward", "5173"]).is_ok());
    }

    #[test]
    fn send_ends_with_the_enter_key() {
        assert_eq!(typed("ls".into(), false), "ls\r");
        assert_eq!(typed("ls".into(), true), "ls");
    }
}

#[cfg(test)]
mod import_tests {
    use super::{only_session, sessions_starting};
    use tomo_proto::{AgentKind, ScannedSession};

    fn session(id: &str) -> ScannedSession {
        ScannedSession {
            kind: AgentKind::Claude,
            session_id: id.into(),
            folder: "/w".into(),
            folder_exists: true,
            title: None,
            branch: None,
            updated_at_ms: 0,
            turns: 1,
            worktree_id: None,
        }
    }

    #[test]
    fn the_start_of_an_id_picks_one_session() {
        let found = [session("ab12"), session("ab34"), session("ab"), session("cd")];
        let pick = |start: &str| only_session(&sessions_starting(&found, Some(start)), start).map(|s| s.session_id.clone()).map_err(|e| e.to_string());
        assert_eq!(pick("ab1"), Ok("ab12".into()));
        assert_eq!(pick("ab"), Ok("ab".into()), "an exact id wins over the ids that it starts");
        assert!(pick("a").unwrap_err().contains("3 sessions"));
        assert!(pick("zz").unwrap_err().contains("--list"));
        assert_eq!(sessions_starting(&found, None).len(), 4);
    }
}
