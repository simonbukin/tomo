//! Spaces: a place with tabs. A worktree is a space with git; a loose space is a name and a folder, kept as a
//! `worktree_meta` row with no repo, so tabs, agents, attention, sleep, and restore work for it unchanged.

use crate::layout;
use crate::store::TabRow;
use itertools::Itertools;
use tomo_proto::{Id, LayoutNode};

pub const LOOSE: &str = "";

pub fn is_loose(repo_id: &str) -> bool {
    repo_id == LOOSE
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

    #[test]
    fn tabs_with_one_pane_do_not_change() {
        let tabs = vec![tab("a", "w", 0, leaf("p1")), tab("b", "w", 1, leaf("p2"))];
        let (out, moved) = one_pane_per_tab(tabs.clone(), |_| None, || unreachable!());
        assert_eq!(out.iter().map(|t| (t.id.clone(), t.position)).collect::<Vec<_>>(), tabs.iter().map(|t| (t.id.clone(), t.position)).collect::<Vec<_>>());
        assert!(moved.is_empty());
    }
}
