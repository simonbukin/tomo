//! Mods: ES modules that the app runs in a worker to add a status item, an inspector section, or a page. The daemon
//! ships examples and reads a person's own from `<data dir>/mods/<name>.js`; it never runs them.

use crate::daemon::Daemon;
use crate::user_files;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tomo_proto::{Event, ModFile};

const BUILTIN: [(&str, &str); 8] = [
    ("clock", include_str!("../mods/clock.js")),
    ("needs-you", include_str!("../mods/needs-you.js")),
    ("agent-board", include_str!("../mods/agent-board.js")),
    ("git-pulse", include_str!("../mods/git-pulse.js")),
    ("ports", include_str!("../mods/ports.js")),
    ("dirty-trees", include_str!("../mods/dirty-trees.js")),
    ("focus", include_str!("../mods/focus.js")),
    ("hello", include_str!("../mods/hello.js")),
];

const GUIDE: &str = include_str!("../mods/README.md");

pub fn dir(config: &Path) -> PathBuf {
    config.parent().map(|d| d.join("mods")).unwrap_or_else(|| PathBuf::from("mods"))
}

/// `// key: value` in the comment lines at the top of a mod.
fn header(source: &str, key: &str) -> Option<String> {
    source
        .lines()
        .take_while(|l| l.trim_start().starts_with("//"))
        .find_map(|l| l.trim_start().trim_start_matches('/').trim().split_once(':').filter(|(k, _)| k.trim() == key).map(|(_, v)| v.trim().to_string()))
}

fn mod_file(file: user_files::UserFile) -> ModFile {
    let label = header(&file.text, "label").unwrap_or_else(|| file.name.replace('-', " "));
    let about = header(&file.text, "about").unwrap_or_default();
    ModFile { name: file.name, label, about, source: file.text, builtin: file.builtin }
}

pub fn list(dir: &Path) -> Vec<ModFile> {
    user_files::list(dir, "js", &BUILTIN).into_iter().map(mod_file).collect()
}

pub async fn watch(daemon: Arc<Daemon>) {
    let dir = dir(&daemon.paths.config);
    user_files::watch(daemon, dir.clone(), GUIDE, move |daemon| {
        Daemon::emit(&mut daemon.lock(), Event::ModsChanged { mods: list(&dir) });
    })
    .await;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_mod_header_gives_its_label_and_about() {
        let m = mod_file(user_files::UserFile { name: "x".into(), text: "// label: Clock\n// about: The time.\nexport default {}".into(), builtin: false });
        assert_eq!((m.label.as_str(), m.about.as_str()), ("Clock", "The time."));
        let plain = mod_file(user_files::UserFile { name: "my-mod".into(), text: "export default {}".into(), builtin: false });
        assert_eq!((plain.label.as_str(), plain.about.as_str()), ("my mod", ""));
    }

    #[test]
    fn every_example_has_a_label_and_says_what_it_does() {
        for (name, source) in BUILTIN {
            assert!(header(source, "label").is_some() && header(source, "about").is_some(), "{name}");
            assert!(source.contains("export default"), "{name}");
        }
    }
}
