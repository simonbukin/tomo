use std::collections::HashSet;
use std::io::{ErrorKind, Read};
use std::os::unix::io::AsRawFd;
use std::os::unix::process::CommandExt;
use std::process::{Child, ChildStdout, Command, Stdio};
use std::time::{Duration, Instant};

const MARK: &str = "__TOMO_PATH__";
const LOGIN_SHELL_TIMEOUT: Duration = Duration::from_secs(2);
const POLL: Duration = Duration::from_millis(20);

/// The `n` fields between the marks of `printf MARK a MARK b MARK`, once every mark has come.
pub fn marked_fields(output: &str, n: usize) -> Option<Vec<&str>> {
    (output.matches(MARK).count() > n).then(|| output.split(MARK).skip(1).take(n).collect())
}

pub fn merge_paths(login: &str, current: &str) -> String {
    let mut seen = HashSet::new();
    login.split(':').chain(current.split(':')).filter(|dir| !dir.is_empty() && seen.insert(*dir)).collect::<Vec<_>>().join(":")
}

fn lacks_tool_dirs(path: &str, home: &str) -> bool {
    let has = |dir: &str| path.split(':').any(|entry| entry == dir);
    let no_package_manager = !has("/opt/homebrew/bin") && !has("/usr/local/bin");
    no_package_manager || !has(&format!("{home}/.local/bin"))
}

fn drain(stdout: &mut ChildStdout, output: &mut Vec<u8>) -> bool {
    let mut chunk = [0u8; 4096];
    loop {
        match stdout.read(&mut chunk) {
            Ok(0) => return false,
            Ok(n) => output.extend_from_slice(&chunk[..n]),
            Err(e) if e.kind() == ErrorKind::WouldBlock => return true,
            Err(e) if e.kind() == ErrorKind::Interrupted => continue,
            Err(_) => return false,
        }
    }
}

fn read_marked(child: &mut Child, stdout: &mut ChildStdout) -> Option<LoginVars> {
    let deadline = Instant::now() + LOGIN_SHELL_TIMEOUT;
    let mut output = Vec::new();
    loop {
        let exited = !matches!(child.try_wait(), Ok(None));
        let open = drain(stdout, &mut output);
        if let Some([path, agent]) = marked_fields(&String::from_utf8_lossy(&output), 2).as_deref() {
            return Some(LoginVars { path: path.to_string(), ssh_auth_sock: Some(agent.to_string()).filter(|a| !a.is_empty()) });
        }
        if exited || !open || Instant::now() >= deadline {
            return None;
        }
        std::thread::sleep(POLL);
    }
}

pub struct LoginVars {
    pub path: String,
    pub ssh_auth_sock: Option<String>,
}

pub fn login_vars(shell: &str) -> Option<LoginVars> {
    let mut command = Command::new(shell);
    command.args(["-l", "-i", "-c", &format!(r#"printf "{MARK}%s{MARK}%s{MARK}" "$PATH" "$SSH_AUTH_SOCK""#)]).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null());
    // An interactive shell that shares a terminal with a background daemon stops on SIGTTOU; a new session has no terminal.
    unsafe {
        command.pre_exec(|| {
            libc::setsid();
            Ok(())
        });
    }
    let mut child = command.spawn().ok()?;
    let mut stdout = child.stdout.take()?;
    let fd = stdout.as_raw_fd();
    unsafe { libc::fcntl(fd, libc::F_SETFL, libc::fcntl(fd, libc::F_GETFL) | libc::O_NONBLOCK) };
    let vars = read_marked(&mut child, &mut stdout);
    // rc files can start helpers in the shell's process group that outlive it; the group dies with the shell.
    unsafe { libc::killpg(child.id() as libc::pid_t, libc::SIGKILL) };
    let _ = child.wait();
    vars.filter(|v| !v.path.is_empty())
}

pub fn login_path(shell: &str) -> Option<String> {
    login_vars(shell).map(|v| v.path)
}

/// Adopts the login shell PATH when the daemon started with a bare one, as launchd gives a GUI app and systemd gives a user service.
/// Also the login shell's SSH agent, when a profile sets one: the SSH line to a machine uses it, as `ssh` in a
/// terminal does. Call it before any thread exists: it changes the process environment.
pub fn apply() {
    let current = std::env::var("PATH").unwrap_or_default();
    let home = std::env::var("HOME").unwrap_or_default();
    if !lacks_tool_dirs(&current, &home) {
        return;
    }
    let shell = crate::config::default_shell();
    match login_vars(&shell) {
        Some(login) => {
            let merged = merge_paths(&login.path, &current);
            tracing::info!("adopted the login PATH from {shell}: {} bytes, {} entries", merged.len(), merged.split(':').count());
            std::env::set_var("PATH", merged);
            let agent = login.ssh_auth_sock.filter(|a| std::path::Path::new(a).exists() && std::env::var("SSH_AUTH_SOCK").ok().as_deref() != Some(a));
            if let Some(agent) = agent {
                tracing::info!("adopted the SSH agent of the login shell: {agent}");
                std::env::set_var("SSH_AUTH_SOCK", agent);
            }
        }
        None => tracing::warn!("could not read the login PATH from {shell}; keeping {current}"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn marks_cut_the_fields_out_of_shell_noise() {
        assert_eq!(marked_fields("motd\n__TOMO_PATH__/a:/b__TOMO_PATH__/s.sock__TOMO_PATH__\x1b]7;x\x07", 2), Some(vec!["/a:/b", "/s.sock"]));
        assert_eq!(marked_fields("__TOMO_PATH____TOMO_PATH____TOMO_PATH__", 2), Some(vec!["", ""]));
        assert_eq!(marked_fields("__TOMO_PATH__/a:/b__TOMO_PATH__/s.so", 2), None, "the last field is not complete yet");
        assert_eq!(marked_fields("no marks", 2), None);
    }

    #[test]
    fn merge_puts_login_first_without_duplicates_or_empties() {
        assert_eq!(merge_paths("/h/.local/bin::/opt/homebrew/bin:/usr/bin", "/usr/bin:/bin::/h/.local/bin"), "/h/.local/bin:/opt/homebrew/bin:/usr/bin:/bin");
        assert_eq!(merge_paths("", "/usr/bin:/bin"), "/usr/bin:/bin");
        assert_eq!(merge_paths("/a", ""), "/a");
    }

    #[test]
    fn only_a_bare_path_needs_the_login_shell() {
        assert!(lacks_tool_dirs("/usr/bin:/bin:/usr/sbin:/sbin", "/h"));
        assert!(lacks_tool_dirs("/opt/homebrew/bin:/usr/bin", "/h"));
        assert!(lacks_tool_dirs("/h/.local/bin:/usr/bin", "/h"));
        assert!(!lacks_tool_dirs("/h/.local/bin:/usr/local/bin:/usr/bin", "/h"));
        assert!(!lacks_tool_dirs("/opt/homebrew/bin:/h/.local/bin", "/h"));
    }

    #[test]
    fn login_path_reads_through_a_real_shell() {
        assert!(login_path("/bin/sh").is_some_and(|p| p.contains("/usr/bin")));
        assert_eq!(login_path("/nonexistent/shell"), None);
    }
}
