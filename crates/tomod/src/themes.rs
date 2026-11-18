//! Themes: CSS files that set the color tokens and, if they want, the shape of the app. The daemon ships the
//! built-in ones and reads a person's own from `<data dir>/themes/<name>.css`, so the config can name either.

use crate::daemon::Daemon;
use crate::user_files;
use std::path::Path;
use std::sync::Arc;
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

const GUIDE: &str = include_str!("../themes/README.md");

/// The value of `/* key: value */` in the header comment of a theme.
fn header(css: &str, key: &str) -> Option<String> {
    let comment = css.trim_start().strip_prefix("/*")?.split("*/").next()?;
    comment.split(['\n', '·']).find_map(|part| {
        let (k, v) = part.split_once(':')?;
        (k.trim().trim_start_matches('*').trim() == key).then(|| v.trim().to_string())
    })
}

fn theme(file: user_files::UserFile) -> ThemeFile {
    let scheme = header(&file.text, "scheme").filter(|s| s == "light").unwrap_or_else(|| "dark".to_string());
    let label = header(&file.text, "label").unwrap_or_else(|| file.name.replace('-', " "));
    ThemeFile { name: file.name, label, scheme, css: file.text, builtin: file.builtin }
}

/// Every theme, built-in first. A file of the person's own with a built-in name replaces that built-in.
pub fn list(dir: &Path) -> Vec<ThemeFile> {
    user_files::list(dir, "css", &BUILTIN).into_iter().map(theme).collect()
}

pub fn names(dir: &Path) -> Vec<String> {
    list(dir).into_iter().map(|t| t.name).collect()
}

pub fn builtin_names() -> Vec<String> {
    BUILTIN.iter().map(|(name, _)| name.to_string()).collect()
}

/// Sends every theme to the clients when a file in the themes folder changes, then checks the config again: the
/// theme it names can have appeared or gone.
pub async fn watch(daemon: Arc<Daemon>) {
    let dir = crate::config::themes_dir(&daemon.paths.config);
    user_files::watch(daemon, dir.clone(), GUIDE, move |daemon| {
        Daemon::emit(&mut daemon.lock(), Event::ThemesChanged { themes: list(&dir) });
        crate::settings::reload(daemon);
    })
    .await;
}

#[cfg(test)]
mod tests {
    use super::*;

    fn own(name: &str, text: &str) -> user_files::UserFile {
        user_files::UserFile { name: name.into(), text: text.into(), builtin: false }
    }

    #[test]
    fn a_theme_header_gives_its_scheme_and_label() {
        let t = theme(own("x", "/* label: Night Owl · scheme: dark */\n:root { --bg: #000; }"));
        assert_eq!((t.label.as_str(), t.scheme.as_str()), ("Night Owl", "dark"));
        let plain = theme(own("my-theme", ":root{}"));
        assert_eq!((plain.label.as_str(), plain.scheme.as_str()), ("my theme", "dark"), "no header: the name, and dark");
        let multi = theme(own("y", "/*\n * label: Day\n * scheme: light\n */"));
        assert_eq!((multi.label.as_str(), multi.scheme.as_str()), ("Day", "light"));
    }

    #[test]
    fn every_builtin_names_its_scheme_and_label() {
        for (name, css) in BUILTIN {
            assert!(header(css, "scheme").is_some() && header(css, "label").is_some(), "{name}");
        }
    }
}
