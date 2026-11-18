//! The commands that hand a path to the desktop of this OS. A Linux server has no desktop: there `reveal` has no
//! command, and `default_app` uses `xdg-open`, which a headless system does not have.

use std::path::Path;

fn argv(words: &[&str], path: &Path) -> Vec<String> {
    words.iter().map(|w| w.to_string()).chain([path.to_string_lossy().into_owned()]).collect()
}

#[cfg(target_os = "macos")]
pub fn default_app(path: &Path, text: bool) -> Vec<String> {
    argv(if text { &["open", "-t"] } else { &["open"] }, path)
}

#[cfg(not(target_os = "macos"))]
pub fn default_app(path: &Path, _text: bool) -> Vec<String> {
    argv(&["xdg-open"], path)
}

#[cfg(target_os = "macos")]
pub fn reveal(path: &Path) -> Option<Vec<String>> {
    Some(argv(&["open", "-R"], path))
}

#[cfg(not(target_os = "macos"))]
pub fn reveal(_path: &Path) -> Option<Vec<String>> {
    None
}
