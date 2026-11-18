//! Themes: CSS files that set the color tokens and, if they want, the shape of the app. The daemon ships the
//! built-in ones and reads a person's own from `<data dir>/themes/<name>.css`, so the config can name either.

use crate::daemon::Daemon;
use notify::{RecursiveMode, Watcher};
use std::path::Path;
use std::sync::Arc;
use std::time::Duration;
use tomo_proto::{Event, ThemeFile};

const BUILTIN: [(&str, &str); 8] = [
    ("slab-dark", include_str!("../themes/slab-dark.css")),
    ("slab-light", include_str!("../themes/slab-light.css")),
    ("graphite", include_str!("../themes/graphite.css")),
    ("porcelain", include_str!("../themes/porcelain.css")),
    ("moss", include_str!("../themes/moss.css")),
    ("dusk", include_str!("../themes/dusk.css")),
    ("sand", include_str!("../themes/sand.css")),
    ("contrast", include_str!("../themes/contrast.css")),
];

/// The value of `/* key: value */` in the header comment of a theme.
fn header(css: &str, key: &str) -> Option<String> {
    let comment = css.trim_start().strip_prefix("/*")?.split("*/").next()?;
    comment.split(['\n', '·']).find_map(|part| {
        let (k, v) = part.split_once(':')?;
        (k.trim().trim_start_matches('*').trim() == key).then(|| v.trim().to_string())
    })
}

fn theme(name: &str, css: String, builtin: bool) -> ThemeFile {
    let scheme = header(&css, "scheme").filter(|s| s == "light").unwrap_or_else(|| "dark".to_string());
    let label = header(&css, "label").unwrap_or_else(|| name.replace('-', " "));
    ThemeFile { name: name.to_string(), label, scheme, css, builtin }
}

const GUIDE: &str = include_str!("../themes/README.md");

fn write_guide(dir: &Path) -> std::io::Result<()> {
    let path = dir.join("README.md");
    match std::fs::read_to_string(&path) {
        Ok(text) if text == GUIDE => Ok(()),
        _ => std::fs::write(path, GUIDE),
    }
}

pub fn valid_name(name: &str) -> bool {
    !name.is_empty() && name.len() <= 40 && name.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

/// Every theme, built-in first. A file of the person's own with a built-in name replaces that built-in.
pub fn list(dir: &Path) -> Vec<ThemeFile> {
    let mut own: Vec<ThemeFile> = std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|entry| {
            let path = entry.path();
            let name = path.file_stem()?.to_str()?.to_string();
            (path.extension().is_some_and(|e| e == "css") && valid_name(&name)).then_some((name, path))
        })
        .filter_map(|(name, path)| std::fs::read_to_string(&path).ok().map(|css| theme(&name, css, false)))
        .collect();
    own.sort_by(|a, b| a.name.cmp(&b.name));
    let builtin: Vec<ThemeFile> =
        BUILTIN.iter().filter(|(name, _)| !own.iter().any(|t| t.name == *name)).map(|(name, css)| theme(name, css.to_string(), true)).collect();
    builtin.into_iter().chain(own).collect()
}

pub fn names(dir: &Path) -> Vec<String> {
    list(dir).into_iter().map(|t| t.name).collect()
}

/// Sends every theme to the clients when a file in the themes folder changes, then checks the config again: the
/// theme it names can have appeared or gone.
pub async fn watch(daemon: Arc<Daemon>) {
    let dir = crate::config::themes_dir(&daemon.paths.config);
    if let Err(e) = std::fs::create_dir_all(&dir).and_then(|()| write_guide(&dir)) {
        tracing::warn!("themes folder {}: {e}", dir.display());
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
            tracing::warn!("themes watcher unavailable: {e}");
            return;
        }
    };
    if let Err(e) = watcher.watch(&dir, RecursiveMode::NonRecursive) {
        tracing::warn!("themes watcher: {}: {e}", dir.display());
        return;
    }
    while rx.recv().await.is_some() {
        tokio::time::sleep(Duration::from_millis(150)).await;
        while rx.try_recv().is_ok() {}
        let themes = list(&dir);
        Daemon::emit(&mut daemon.lock(), Event::ThemesChanged { themes });
        crate::settings::reload(&daemon);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_theme_header_gives_its_scheme_and_label() {
        let t = theme("x", "/* label: Night Owl · scheme: dark */\n:root { --bg: #000; }".into(), false);
        assert_eq!((t.label.as_str(), t.scheme.as_str()), ("Night Owl", "dark"));
        let plain = theme("my-theme", ":root{}".into(), false);
        assert_eq!((plain.label.as_str(), plain.scheme.as_str()), ("my theme", "dark"), "no header: the name, and dark");
        let multi = theme("y", "/*\n * label: Day\n * scheme: light\n */".into(), false);
        assert_eq!((multi.label.as_str(), multi.scheme.as_str()), ("Day", "light"));
    }

    #[test]
    fn own_themes_join_the_builtins_and_can_replace_one() {
        let dir = std::env::temp_dir().join(format!("tomo-themes-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("night.css"), "/* scheme: dark */").unwrap();
        std::fs::write(dir.join("porcelain.css"), "/* label: My Porcelain · scheme: light */").unwrap();
        std::fs::write(dir.join("Bad Name.css"), "").unwrap();
        std::fs::write(dir.join("notes.txt"), "").unwrap();
        let all = list(&dir);
        assert!(all.iter().any(|t| t.name == "night" && !t.builtin));
        let paper: Vec<_> = all.iter().filter(|t| t.name == "porcelain").collect();
        assert_eq!(paper.len(), 1);
        assert_eq!((paper[0].label.as_str(), paper[0].builtin), ("My Porcelain", false));
        assert!(!all.iter().any(|t| t.name == "Bad Name"));
        assert_eq!(list(&dir.join("missing")).len(), BUILTIN.len(), "no folder: the built-ins");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn every_builtin_names_its_scheme_and_label() {
        for (name, css) in BUILTIN {
            assert!(header(css, "scheme").is_some() && header(css, "label").is_some(), "{name}");
        }
    }
}
