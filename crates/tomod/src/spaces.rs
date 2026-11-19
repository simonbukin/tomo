//! Spaces: a place with tabs. A worktree is a space with git; a loose space is a name and a folder, kept as a
//! `worktree_meta` row with no repo, so tabs, agents, attention, sleep, and restore work for it unchanged.

use crate::layout;
use crate::store::{PaneRow, TabRow};
use itertools::Itertools;
use std::path::Path;
use tomo_proto::{Id, LayoutNode, PaneKind};

pub const LOOSE: &str = "";

pub fn is_loose(repo_id: &str) -> bool {
    repo_id == LOOSE
}

/// The name of a loose space that has no name of its own: the folder its first terminal is in, or its own folder
/// while it has no terminal. It follows that terminal until the space is renamed. The home folder is "home".
pub fn plain_name(first_terminal_cwd: Option<&Path>, folder: &Path, home: Option<&Path>) -> String {
    let at = first_terminal_cwd.unwrap_or(folder);
    if home.is_some_and(|h| h == at) {
        return "home".into();
    }
    at.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| at.to_string_lossy().into_owned())
}

/// The terminal of the first tab of a space that holds one.
pub fn first_terminal<'a>(worktree_id: &str, tabs: impl Iterator<Item = &'a TabRow>, panes: &[&'a PaneRow]) -> Option<&'a PaneRow> {
    tabs.filter(|t| t.worktree_id == worktree_id)
        .sorted_by_key(|t| t.position)
        .find_map(|t| panes.iter().copied().find(|p| p.tab_id == t.id && p.kind == PaneKind::Terminal))
}

/// A tab is one terminal. Each pane of a split tab gets a tab of its own, right after the tab it was in; positions
/// are numbered again within each space. Returns the tabs and, for each pane that moved, its new tab.
pub fn one_pane_per_tab(tabs: Vec<TabRow>, title_of: impl Fn(&str) -> Option<String>, mut new_id: impl FnMut() -> Id) -> (Vec<TabRow>, Vec<(Id, Id)>) {
    let mut moved = Vec::new();
    let split: Vec<TabRow> = tabs
        .into_iter()
        .sorted_by(|a, b| a.worktree_id.cmp(&b.worktree_id).then(a.position.cmp(&b.position)))
        .flat_map(|tab| {
            let all = layout::pane_ids(&tab.layout);
            let focused = tab.active_pane_id.clone().filter(|p| all.contains(p));
            let panes: Vec<Id> = focused.iter().cloned().chain(all.iter().filter(|p| Some(*p) != focused.as_ref()).cloned()).collect();
            let Some((first, rest)) = panes.split_first() else { return vec![tab] };
            if rest.is_empty() {
                return vec![tab];
            }
            let extra: Vec<TabRow> = rest
                .iter()
                .map(|pane| {
                    let id = new_id();
                    moved.push((pane.clone(), id.clone()));
                    TabRow {
                        id,
                        worktree_id: tab.worktree_id.clone(),
                        title: title_of(pane).unwrap_or_else(|| tab.title.clone()),
                        position: 0,
                        layout: LayoutNode::Leaf { pane_id: pane.clone() },
                        active_pane_id: Some(pane.clone()),
                        is_active: false,
                        pinned: false,
                    }
                })
                .collect();
            let kept = TabRow { layout: LayoutNode::Leaf { pane_id: first.clone() }, active_pane_id: Some(first.clone()), ..tab };
            [vec![kept], extra].concat()
        })
        .collect();
    let numbered = split
        .into_iter()
        .chunk_by(|t| t.worktree_id.clone())
        .into_iter()
        .flat_map(|(_, group)| group.enumerate().map(|(i, t)| TabRow { position: i as i64, ..t }).collect::<Vec<_>>())
        .collect();
    (numbered, moved)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn leaf(p: &str) -> LayoutNode {
        LayoutNode::Leaf { pane_id: p.into() }
    }

    fn split(a: LayoutNode, b: LayoutNode) -> LayoutNode {
        LayoutNode::Split { id: "s".into(), direction: tomo_proto::SplitDirection::Vertical, ratio: 0.5, first: Box::new(a), second: Box::new(b) }
    }

    fn tab(id: &str, worktree: &str, position: i64, layout: LayoutNode) -> TabRow {
        TabRow { id: id.into(), worktree_id: worktree.into(), title: format!("T{id}"), position, layout, active_pane_id: None, is_active: position == 0, pinned: false }
    }

    #[test]
    fn a_split_tab_becomes_one_tab_per_pane_right_after_it() {
        let tabs = vec![tab("a", "w", 0, split(leaf("p1"), split(leaf("p2"), leaf("p3")))), tab("b", "w", 1, leaf("p4")), tab("c", "x", 0, leaf("p5"))];
        let mut n = 0;
        let (out, moved) = one_pane_per_tab(tabs, |p| (p == "p2").then(|| "logs".to_string()), || {
            n += 1;
            format!("new{n}")
        });
        let w: Vec<(&str, i64, Vec<Id>)> = out.iter().filter(|t| t.worktree_id == "w").map(|t| (t.id.as_str(), t.position, layout::pane_ids(&t.layout))).collect();
        assert_eq!(w, [("a", 0, vec!["p1".to_string()]), ("new1", 1, vec!["p2".into()]), ("new2", 2, vec!["p3".into()]), ("b", 3, vec!["p4".into()])]);
        assert_eq!(moved, [("p2".to_string(), "new1".to_string()), ("p3".into(), "new2".into())]);
        assert_eq!(out.iter().find(|t| t.id == "new1").map(|t| t.title.as_str()), Some("logs"), "a pane's own title names its tab");
        assert_eq!(out.iter().find(|t| t.id == "new2").map(|t| t.title.as_str()), Some("Ta"));
        assert_eq!(out.iter().filter(|t| t.is_active).map(|t| t.id.as_str()).collect::<Vec<_>>(), ["a", "c"], "the active tab stays active");
    }

    #[test]
    fn the_pane_that_had_focus_stays_in_the_tab() {
        let tabs = vec![TabRow { active_pane_id: Some("p2".into()), ..tab("a", "w", 0, split(leaf("p1"), leaf("p2"))) }];
        let (out, moved) = one_pane_per_tab(tabs, |_| None, || "new".into());
        assert_eq!(out.iter().find(|t| t.id == "a").map(|t| layout::pane_ids(&t.layout)), Some(vec!["p2".to_string()]));
        assert_eq!(moved, [("p1".to_string(), "new".to_string())]);
    }

    fn pane(id: &str, tab: &str, cwd: &str, kind: PaneKind) -> PaneRow {
        PaneRow {
            id: id.into(),
            tab_id: tab.into(),
            worktree_id: "w".into(),
            user_title: None,
            cwd: cwd.into(),
            cols: 80,
            rows: 24,
            agent_kind: None,
            session_ref: None,
            created_at_ms: 0,
            kind,
            editor: None,
            sleep: None,
            keep_awake: false,
        }
    }

    #[test]
    fn a_plain_space_is_named_after_the_folder_of_its_first_terminal() {
        let home = Path::new("/Users/you");
        assert_eq!(plain_name(None, home, Some(home)), "home", "a new space starts in the home folder");
        assert_eq!(plain_name(Some(Path::new("/Users/you/code/scratch")), home, Some(home)), "scratch", "it follows a cd");
        assert_eq!(plain_name(Some(home), Path::new("/Users/you/code"), Some(home)), "home");
        assert_eq!(plain_name(None, Path::new("/srv/notes"), None), "notes", "with no terminal it is its own folder");
        assert_eq!(plain_name(Some(Path::new("/")), home, Some(home)), "/");
    }

    #[test]
    fn the_first_terminal_is_in_the_leftmost_tab_that_has_one() {
        let tabs = [tab("b", "w", 1, leaf("p2")), tab("a", "w", 0, leaf("p1")), tab("c", "x", 0, leaf("p3"))];
        let editor = pane("p1", "a", "/a", PaneKind::Editor);
        let shell = pane("p2", "b", "/b", PaneKind::Terminal);
        let other = pane("p3", "c", "/c", PaneKind::Terminal);
        let panes = [&editor, &shell, &other];
        assert_eq!(first_terminal("w", tabs.iter(), &panes).map(|p| p.id.as_str()), Some("p2"), "an editor tab is skipped");
        assert_eq!(first_terminal("x", tabs.iter(), &panes).map(|p| p.id.as_str()), Some("p3"));
        assert!(first_terminal("y", tabs.iter(), &panes).is_none());
    }

    #[test]
    fn tabs_with_one_pane_do_not_change() {
        let tabs = vec![tab("a", "w", 0, leaf("p1")), tab("b", "w", 1, leaf("p2"))];
        let (out, moved) = one_pane_per_tab(tabs.clone(), |_| None, || unreachable!());
        assert_eq!(out.iter().map(|t| (t.id.clone(), t.position)).collect::<Vec<_>>(), tabs.iter().map(|t| (t.id.clone(), t.position)).collect::<Vec<_>>());
        assert!(moved.is_empty());
    }
}
