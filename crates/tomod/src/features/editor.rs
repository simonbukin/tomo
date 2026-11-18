//! Opens a file location from terminal output in the configured editor.

use std::path::Path;
use std::process::{Command, Stdio};

/// Fills `editor_command` for one location. With a `{line}` placeholder the
/// command places the numbers itself; otherwise `{path}` becomes `path:line:col`,
/// the form that Zed and Sublime Text read. A command without `{path}` gets
/// the target appended.
pub fn location_argv(editor: &[String], path: &Path, line: Option<u32>, col: Option<u32>) -> Vec<String> {
    let path = path.to_string_lossy();
    let explicit = editor.iter().any(|a| a.contains("{line}"));
    let target = match (explicit, line, col) {
        (false, Some(l), Some(c)) => format!("{path}:{l}:{c}"),
        (false, Some(l), None) => format!("{path}:{l}"),
        _ => path.to_string(),
    };
    let (line, col) = (line.unwrap_or(1).to_string(), col.unwrap_or(1).to_string());
    let filled = editor.iter().map(|a| a.replace("{path}", &target).replace("{line}", &line).replace("{col}", &col));
    if editor.iter().any(|a| a.contains("{path}")) {
        filled.collect()
    } else {
        filled.chain(std::iter::once(target.clone())).collect()
    }
}

/// The command that opens `path` on the SSH target `target` in the remote mode of the configured editor.
/// `None` for an editor without a remote mode that Tomo knows.
pub fn remote_argv(editor: &[String], target: &str, path: &str, line: Option<u32>) -> Option<Vec<String>> {
    let program = editor.first()?;
    let name = Path::new(program).file_name()?.to_string_lossy().to_lowercase();
    let at = |p: &str| line.map_or(p.to_string(), |l| format!("{p}:{l}"));
    match name.as_str() {
        "code" | "code-insiders" | "cursor" | "windsurf" | "codium" | "vscodium" => {
            let goto = line.map(|_| "-g".to_string());
            Some([program.clone(), "--remote".into(), format!("ssh-remote+{target}")].into_iter().chain(goto).chain([at(path)]).collect())
        }
        "zed" | "zed-preview" => Some(vec![program.clone(), at(&format!("ssh://{target}{}", url_path(path)))]),
        _ => None,
    }
}

/// Percent-encodes each segment of a path for a URL, and keeps the `/` between them (RFC 3986, section 3.3).
fn url_path(path: &str) -> String {
    path.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' | b'/' => char::from(b).to_string(),
            _ => format!("%{b:02X}"),
        })
        .collect()
}

pub(crate) fn spawn_detached(argv: &[String], cwd: &Path) -> std::io::Result<()> {
    let (program, args) = argv.split_first().ok_or_else(|| std::io::Error::new(std::io::ErrorKind::InvalidInput, "editor_command is empty"))?;
    let mut cmd = Command::new(program);
    cmd.args(args).current_dir(cwd).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        cmd.process_group(0);
    }
    let mut child = cmd.spawn()?;
    std::thread::spawn(move || child.wait());
    Ok(())
}

/// Starts the editor and does not wait for it. When the editor cannot start,
/// opens the file with the default app and returns a warning for the user.
pub fn open_location(editor: &[String], path: &Path, line: Option<u32>, col: Option<u32>) -> Option<String> {
    let cwd = if path.is_dir() { path } else { path.parent().unwrap_or(path) };
    let argv = location_argv(editor, path, line, col);
    match spawn_detached(&argv, cwd) {
        Ok(()) => None,
        Err(e) => {
            let _ = spawn_detached(&crate::desktop::default_app(path, false), cwd);
            Some(format!("{} did not start ({e}); opened with the default app instead", argv.first().map(String::as_str).unwrap_or("editor")))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn argv(editor: &[&str], line: Option<u32>, col: Option<u32>) -> Vec<String> {
        let editor: Vec<String> = editor.iter().map(|s| s.to_string()).collect();
        location_argv(&editor, Path::new("/w/src/a.rs"), line, col)
    }

    #[test]
    fn an_editor_with_a_remote_mode_opens_a_path_of_another_machine() {
        let editor = |cmd: &[&str]| cmd.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        assert_eq!(remote_argv(&editor(&["code"]), "me@studio", "/w/a.rs", None).unwrap(), ["code", "--remote", "ssh-remote+me@studio", "/w/a.rs"]);
        assert_eq!(remote_argv(&editor(&["/usr/local/bin/cursor", "{path}"]), "studio", "/w/a.rs", Some(7)).unwrap(), ["/usr/local/bin/cursor", "--remote", "ssh-remote+studio", "-g", "/w/a.rs:7"]);
        assert_eq!(remote_argv(&editor(&["zed"]), "me@studio", "/w/a.rs", Some(3)).unwrap(), ["zed", "ssh://me@studio/w/a.rs:3"]);
        assert_eq!(
            remote_argv(&editor(&["zed"]), "me@studio", "/w/my notes/#1?x=100%.md", Some(2)).unwrap(),
            ["zed", "ssh://me@studio/w/my%20notes/%231%3Fx%3D100%25.md:2"]
        );
        assert_eq!(remote_argv(&editor(&["zed"]), "studio", "/w/caf\u{e9}.rs", None).unwrap(), ["zed", "ssh://studio/w/caf%C3%A9.rs"]);
        assert!(remote_argv(&editor(&["subl"]), "studio", "/w/a.rs", None).is_none());
        assert!(remote_argv(&[], "studio", "/w/a.rs", None).is_none());
    }

    #[test]
    fn path_placeholder_takes_line_and_column() {
        assert_eq!(argv(&["zed", "{path}"], Some(12), Some(3)), ["zed", "/w/src/a.rs:12:3"]);
        assert_eq!(argv(&["zed", "{path}"], Some(12), None), ["zed", "/w/src/a.rs:12"]);
        assert_eq!(argv(&["zed", "{path}"], None, None), ["zed", "/w/src/a.rs"]);
        assert_eq!(argv(&["subl"], Some(4), None), ["subl", "/w/src/a.rs:4"]);
    }

    #[test]
    fn explicit_line_placeholders_keep_the_path_plain() {
        assert_eq!(argv(&["code", "-g", "{path}:{line}:{col}"], Some(7), None), ["code", "-g", "/w/src/a.rs:7:1"]);
        assert_eq!(argv(&["vim", "+{line}", "{path}"], Some(9), Some(2)), ["vim", "+9", "/w/src/a.rs"]);
    }

    #[test]
    fn a_fake_editor_receives_the_location_without_blocking() {
        let dir = std::env::temp_dir().join(format!("tomo-qol-os-editor-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let out = dir.join("args.txt");
        let script = dir.join("fake-editor");
        std::fs::write(&script, format!("#!/bin/sh\nprintf '%s\\n' \"$@\" > '{}.tmp' && mv '{0}.tmp' '{0}'\n", out.display())).unwrap();
        std::fs::set_permissions(&script, std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
        let file = dir.join("main.rs");
        std::fs::write(&file, "fn main() {}\n").unwrap();
        let warning = open_location(&[script.to_string_lossy().into_owned(), "{path}".into()], &file, Some(12), Some(3));
        assert_eq!(warning, None);
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
        while !out.exists() && std::time::Instant::now() < deadline {
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        assert_eq!(std::fs::read_to_string(&out).unwrap(), format!("{}:12:3\n", file.display()));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_missing_or_empty_editor_cannot_start() {
        assert!(spawn_detached(&["/nonexistent/tomo-no-editor".to_string()], Path::new("/tmp")).is_err());
        assert!(spawn_detached(&[], Path::new("/tmp")).is_err());
    }
}
