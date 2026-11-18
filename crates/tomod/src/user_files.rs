//! Folders of a person's own files that change the app: themes and mods. Each holds built-in files compiled into
//! the daemon and the person's own, and the daemon tells the clients when one changes.

use crate::daemon::Daemon;
use notify::{RecursiveMode, Watcher};
use std::path::Path;
use std::sync::Arc;
use std::time::Duration;

pub struct UserFile {
    pub name: String,
    pub text: String,
    pub builtin: bool,
}

pub fn valid_name(name: &str) -> bool {
    !name.is_empty() && name.len() <= 40 && name.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

/// A theme or a mod is a short text file. A larger file, or a pipe or a device with the right name, is left out, so
/// the list never blocks the daemon.
const MAX_FILE_BYTES: u64 = 256 * 1024;

/// The built-in files, then the person's own `<name>.<ext>` files in `dir`, by name. An own file with a built-in name
/// replaces that built-in.
pub fn list(dir: &Path, ext: &str, builtin: &[(&str, &str)]) -> Vec<UserFile> {
    let mut own: Vec<UserFile> = std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|entry| {
            let path = entry.path();
            let name = path.file_stem()?.to_str()?.to_string();
            let small_file = std::fs::metadata(&path).is_ok_and(|m| m.is_file() && m.len() <= MAX_FILE_BYTES);
            (path.extension().is_some_and(|e| e == ext) && valid_name(&name) && small_file).then_some((name, path))
        })
        .filter_map(|(name, path)| std::fs::read_to_string(&path).ok().map(|text| UserFile { name, text, builtin: false }))
        .collect();
    own.sort_by(|a, b| a.name.cmp(&b.name));
    let builtin: Vec<UserFile> = builtin
        .iter()
        .filter(|(name, _)| !own.iter().any(|f| f.name == *name))
        .map(|(name, text)| UserFile { name: name.to_string(), text: text.to_string(), builtin: true })
        .collect();
    builtin.into_iter().chain(own).collect()
}

/// Keeps `guide` as `README.md` in `dir`, then calls `changed` after each burst of changes in the folder.
pub async fn watch(daemon: Arc<Daemon>, dir: std::path::PathBuf, guide: &'static str, changed: impl Fn(&Arc<Daemon>)) {
    let ready = std::fs::create_dir_all(&dir).and_then(|()| match std::fs::read_to_string(dir.join("README.md")) {
        Ok(text) if text == guide => Ok(()),
        _ => std::fs::write(dir.join("README.md"), guide),
    });
    if let Err(e) = ready {
        tracing::warn!("{}: {e}", dir.display());
        return;
    }
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<()>();
    let mut watcher = match notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
        if res.is_ok() {
            let _ = tx.send(());
        }
    }) {
        Ok(w) => w,
        Err(e) => {
            tracing::warn!("watcher unavailable for {}: {e}", dir.display());
            return;
        }
    };
    if let Err(e) = watcher.watch(&dir, RecursiveMode::NonRecursive) {
        tracing::warn!("watch {}: {e}", dir.display());
        return;
    }
    while rx.recv().await.is_some() {
        tokio::time::sleep(Duration::from_millis(150)).await;
        while rx.try_recv().is_ok() {}
        changed(&daemon);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_pipe_or_a_large_file_is_left_out_and_does_not_block() {
        let dir = std::env::temp_dir().join(format!("tomo-user-files-special-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("fine.css"), ":root {}").unwrap();
        std::fs::write(dir.join("huge.css"), vec![b' '; MAX_FILE_BYTES as usize + 1]).unwrap();
        let fifo = std::ffi::CString::new(dir.join("pipe.css").to_str().unwrap()).unwrap();
        assert_eq!(unsafe { libc::mkfifo(fifo.as_ptr(), 0o644) }, 0);
        let names: Vec<String> = list(&dir, "css", &[]).into_iter().map(|f| f.name).collect();
        assert_eq!(names, ["fine"]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn own_files_join_the_builtins_and_can_replace_one() {
        let dir = std::env::temp_dir().join(format!("tomo-user-files-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("night.css"), "own").unwrap();
        std::fs::write(dir.join("day.css"), "mine").unwrap();
        std::fs::write(dir.join("Bad Name.css"), "").unwrap();
        std::fs::write(dir.join("notes.txt"), "").unwrap();
        let all = list(&dir, "css", &[("day", "builtin"), ("dusk", "builtin")]);
        let names: Vec<(&str, &str, bool)> = all.iter().map(|f| (f.name.as_str(), f.text.as_str(), f.builtin)).collect();
        assert_eq!(names, [("dusk", "builtin", true), ("day", "mine", false), ("night", "own", false)]);
        assert_eq!(list(&dir.join("missing"), "css", &[("day", "x")]).len(), 1, "no folder: the built-ins");
        let _ = std::fs::remove_dir_all(dir);
    }
}
