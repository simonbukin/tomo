//! The local copy of what another machine's daemon shows, and the id rewrite between the two daemons.
//!
//! Every id of a remote machine carries `<machine>/` in front on this side. The rewrite works on JSON by key
//! name, so a new call or event that uses these keys needs no code here.

use serde_json::Value;
use tomo_proto::*;

const ID_KEYS: &[&str] = &[
    "worktree_id",
    "pane_id",
    "tab_id",
    "repo_id",
    "split_id",
    "split_from",
    "pane_a",
    "pane_b",
    "target_pane_id",
    "attention_id",
    "active_pane_id",
];

/// Every id that Tomo makes has 12 lowercase hex digits (`daemon::new_id`, `daemon::path_id`). Under the bare key
/// `id`, a value of another shape belongs to someone else: an agent session, a subagent, an action.
fn is_tomo_id(s: &str) -> bool {
    s.len() == 12 && s.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn is_id(key: &str, value: &str) -> bool {
    match key {
        "id" => is_tomo_id(value) || machine_of(value).is_some(),
        _ => ID_KEYS.contains(&key),
    }
}

fn rewrite(v: &mut Value, f: &dyn Fn(&str) -> Option<String>) {
    match v {
        Value::Object(map) => {
            for (k, child) in map.iter_mut() {
                match child {
                    Value::String(s) if is_id(k, s) => {
                        if let Some(new) = f(s) {
                            *s = new;
                        }
                    }
                    _ => rewrite(child, f),
                }
            }
        }
        Value::Array(items) => items.iter_mut().for_each(|c| rewrite(c, f)),
        _ => {}
    }
}

/// An empty id stays empty: a loose space has no repository on any machine.
pub fn prefix_ids(v: &mut Value, machine: &str) {
    rewrite(v, &|s| (!s.is_empty()).then(|| format!("{machine}{MACHINE_SEP}{s}")));
}

pub fn strip_ids(v: &mut Value, machine: &str) {
    let lead = format!("{machine}{MACHINE_SEP}");
    rewrite(v, &|s| s.strip_prefix(&lead).map(str::to_string));
}

pub fn machines_named(v: &Value, known: &[&str]) -> Vec<String> {
    fn walk(v: &Value, known: &[&str], out: &mut Vec<String>) {
        match v {
            Value::Object(map) => map.iter().for_each(|(k, child)| match child {
                Value::String(s) if is_id(k, s) => {
                    if let Some(m) = machine_of(s).filter(|m| known.contains(m)) {
                        if !out.iter().any(|o| o == m) {
                            out.push(m.to_string());
                        }
                    }
                }
                _ => walk(child, known, out),
            }),
            Value::Array(items) => items.iter().for_each(|c| walk(c, known, out)),
            _ => {}
        }
    }
    let mut out = Vec::new();
    walk(v, known, &mut out);
    out
}

/// What happens to an event of another machine that only an addon knows. `Drop`: it is about that machine as a
/// whole, and not about one of its spaces.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Relay {
    Forward,
    Drop,
}

#[derive(Debug)]
pub enum Effect {
    /// Send the merged list of every machine again.
    Repos,
    Worktrees,
    Resources,
    Forward(Event),
}

#[derive(Debug, Default, Clone)]
pub struct Mirror {
    pub repos: Vec<Repo>,
    pub worktrees: Vec<Worktree>,
    pub tabs: Vec<Tab>,
    pub panes: Vec<Pane>,
    pub agents: Vec<AgentPresence>,
    pub attention: Vec<AttentionItem>,
    pub resources: Vec<WorktreeResources>,
    pub addons: Value,
}

fn upsert<T>(list: &mut Vec<T>, item: T, same: impl Fn(&T, &T) -> bool) {
    match list.iter().position(|x| same(x, &item)) {
        Some(i) => list[i] = item,
        None => list.push(item),
    }
}

impl Mirror {
    pub fn from_snapshot(s: Snapshot, addons: Value) -> Self {
        let c = s.core;
        Mirror {
            repos: c.repos,
            worktrees: c.worktrees,
            tabs: c.tabs,
            panes: c.panes,
            agents: c.agents,
            attention: c.attention,
            resources: c.resources,
            addons,
        }
    }

    /// `addon` keeps the addon part for an event that Core does not know, and says if the event goes on to clients.
    pub fn apply(&mut self, event: Event, now: u64, addon: impl FnOnce(&mut Value, &Event) -> Relay) -> Vec<Effect> {
        use Effect::*;
        match event {
            Event::ReposChanged { repos } => {
                self.repos = repos;
                vec![Repos]
            }
            Event::WorktreesChanged { worktrees } => {
                self.worktrees = worktrees;
                vec![Worktrees]
            }
            Event::Resources { worktrees } => {
                self.resources = worktrees;
                vec![Resources]
            }
            Event::TabsChanged { worktree_id, tabs } => {
                let kept: Vec<Id> = tabs.iter().flat_map(|t| crate::layout::pane_ids(&t.layout)).collect();
                self.panes.retain(|p| p.worktree_id != worktree_id || kept.contains(&p.id));
                self.tabs.retain(|t| t.worktree_id != worktree_id);
                self.tabs.extend(tabs.iter().cloned());
                // The daemon there sends no `worktrees_changed` for a tab change, but a space here shows its count.
                let counts = (tabs.len(), kept.len());
                let space = self.worktrees.iter_mut().find(|w| w.id == worktree_id).filter(|w| (w.tab_count, w.pane_count) != counts);
                let recount = space.map(|w| (w.tab_count, w.pane_count) = counts).is_some();
                let tabs_event = Forward(Event::TabsChanged { worktree_id, tabs });
                if recount { vec![tabs_event, Effect::Worktrees] } else { vec![tabs_event] }
            }
            Event::PaneChanged { pane } => {
                upsert(&mut self.panes, pane.clone(), |a, b| a.id == b.id);
                vec![Forward(Event::PaneChanged { pane })]
            }
            Event::PaneExited { pane_id, exit_code } => {
                if let Some(p) = self.panes.iter_mut().find(|p| p.id == pane_id) {
                    p.live = false;
                    p.exit_code = exit_code;
                }
                vec![Forward(Event::PaneExited { pane_id, exit_code })]
            }
            Event::AgentChanged { agent } => {
                upsert(&mut self.agents, agent.clone(), |a, b| a.pane_id == b.pane_id);
                vec![Forward(Event::AgentChanged { agent })]
            }
            Event::AgentRemoved { pane_id } => {
                self.agents.retain(|a| a.pane_id != pane_id);
                vec![Forward(Event::AgentRemoved { pane_id })]
            }
            Event::AttentionAdded { item } => {
                upsert(&mut self.attention, item.clone(), |a, b| a.id == b.id);
                vec![Forward(Event::AttentionAdded { item })]
            }
            Event::AttentionResolved { id } => {
                self.attention.retain(|a| a.id != id);
                vec![Forward(Event::AttentionResolved { id })]
            }
            Event::AttentionViewed { id } => {
                if let Some(a) = self.attention.iter_mut().find(|a| a.id == id) {
                    a.viewed_at_ms = Some(now);
                }
                vec![Forward(Event::AttentionViewed { id })]
            }
            Event::AttentionCleared => std::mem::take(&mut self.attention).into_iter().map(|a| Forward(Event::AttentionResolved { id: a.id })).collect(),
            e @ (Event::MetadataChanged { .. }
            | Event::WorktreeArchiving { .. }
            | Event::WorktreeNaming { .. }
            | Event::ActivityAdded { .. }
            | Event::FocusRequest { .. }
            | Event::ZoomRequest { .. }
            | Event::HookRan { .. }
            | Event::FileChanged { .. }
            | Event::PaneOutput { .. }
            | Event::Notice { .. }) => vec![Forward(e)],
            Event::ConfigChanged { .. }
            | Event::ThemesChanged { .. }
            | Event::SystemStats { .. }
            | Event::Diagnostic { .. }
            | Event::SearchResults { .. }
            | Event::MachinesChanged { .. }
            | Event::PortsChanged { .. } => vec![],
            other => match addon(&mut self.addons, &other) {
                Relay::Forward => vec![Forward(other)],
                Relay::Drop => vec![],
            },
        }
    }

    pub fn replace_events(&self, next: &Mirror) -> Vec<Event> {
        let gone_worktrees = self.worktrees.iter().filter(|w| !next.worktrees.iter().any(|n| n.id == w.id));
        let tabs_of = |wid: &str| next.tabs.iter().filter(|t| t.worktree_id == wid).cloned().collect::<Vec<_>>();
        let cleared = gone_worktrees.map(|w| Event::TabsChanged { worktree_id: w.id.clone(), tabs: vec![] });
        let tabbed = next.worktrees.iter().map(|w| Event::TabsChanged { worktree_id: w.id.clone(), tabs: tabs_of(&w.id) });
        let panes = next.panes.iter().map(|p| Event::PaneChanged { pane: p.clone() });
        let agents_gone = self.agents.iter().filter(|a| !next.agents.iter().any(|n| n.pane_id == a.pane_id)).map(|a| Event::AgentRemoved { pane_id: a.pane_id.clone() });
        let agents = next.agents.iter().map(|a| Event::AgentChanged { agent: a.clone() });
        let attention_gone = self.attention.iter().filter(|a| !next.attention.iter().any(|n| n.id == a.id)).map(|a| Event::AttentionResolved { id: a.id.clone() });
        let attention_new = next.attention.iter().filter(|a| !self.attention.iter().any(|o| o.id == a.id)).map(|a| Event::AttentionAdded { item: a.clone() });
        cleared.chain(tabbed).chain(panes).chain(agents_gone).chain(agents).chain(attention_gone).chain(attention_new).collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn ids_get_the_machine_and_lose_it_again() {
        let mut v = json!({
            "id": 7,
            "result": { "id": "0000000000w1", "repo_id": "", "path": "/Users/me/x", "session_id": "s1",
                "tabs": [{ "id": "0000000000t1", "worktree_id": "w1", "layout": { "kind": "leaf", "pane_id": "p1" } }] }
        });
        let before = v.clone();
        prefix_ids(&mut v, "studio");
        assert_eq!(v["id"], 7, "a frame id is a number, not an id of a thing");
        assert_eq!(v["result"]["id"], "0000000000w1", "w is not hex, so this is not a Tomo id");
        assert_eq!(v["result"]["tabs"][0]["worktree_id"], "studio/w1");
        assert_eq!(v["result"]["repo_id"], "", "a loose space has no repository on any machine");
        assert_eq!(v["result"]["path"], "/Users/me/x");
        assert_eq!(v["result"]["session_id"], "s1", "an agent session id belongs to the agent, not to Tomo");
        assert_eq!(v["result"]["tabs"][0]["layout"]["pane_id"], "studio/p1");
        assert_eq!(machines_named(&v, &["studio", "attic"]), vec!["studio".to_string()]);
        assert!(machines_named(&v, &["attic"]).is_empty(), "an unknown name is not a machine");
        strip_ids(&mut v, "studio");
        assert_eq!(v, before);
    }

    #[test]
    fn a_call_can_name_two_machines() {
        let call = json!({ "method": "pane_swap", "params": { "pane_a": "studio/p1", "pane_b": "attic/p2" } });
        assert_eq!(machines_named(&call, &["studio", "attic"]), vec!["studio".to_string(), "attic".to_string()]);
    }

    #[test]
    fn an_id_of_another_owner_keeps_its_value() {
        let mut v = json!({
            "sessions": [{ "id": "3b61d147-77c7-4d71-9108-80a0ee8d8b42", "worktree_id": "0123456789ab" }],
            "actions": [{ "id": "dev", "label": "dev server" }],
            "agent": { "subagents": [{ "id": "a766c82277f3bb403" }] },
            "tab": { "id": "0123456789ab" }
        });
        prefix_ids(&mut v, "studio");
        assert_eq!(v["sessions"][0]["id"], "3b61d147-77c7-4d71-9108-80a0ee8d8b42", "an agent session id");
        assert_eq!(v["sessions"][0]["worktree_id"], "studio/0123456789ab");
        assert_eq!(v["actions"][0]["id"], "dev", "an action id");
        assert_eq!(v["agent"]["subagents"][0]["id"], "a766c82277f3bb403", "a subagent id");
        assert_eq!(v["tab"]["id"], "studio/0123456789ab");
        let mut forged = json!({ "pane_id": "attic/0123456789ab" });
        prefix_ids(&mut forged, "studio");
        assert_eq!(forged["pane_id"], "studio/attic/0123456789ab", "an id that names a third machine still goes back to studio");
    }

    #[test]
    fn a_scanned_session_keeps_its_session_id_and_its_space_gets_the_machine() {
        let scanned = |session_id: &str, worktree_id: Option<&str>| ScannedSession {
            kind: AgentKind::Claude,
            session_id: session_id.into(),
            folder: "/srv/app".into(),
            folder_exists: true,
            title: None,
            branch: None,
            updated_at_ms: 1,
            turns: 1,
            worktree_id: worktree_id.map(str::to_string),
        };
        let list = vec![scanned("3b61d147-77c7-4d71-9108-80a0ee8d8b42", Some("0123456789ab")), scanned("0123456789ab", None), scanned("ses_0123456789abAbCdEfGhIjKlMn", None)];
        let mut v = serde_json::to_value(&list).unwrap();
        prefix_ids(&mut v, "studio");
        let back: Vec<ScannedSession> = serde_json::from_value(v).unwrap();
        assert_eq!(back[0].worktree_id.as_deref(), Some("studio/0123456789ab"));
        let ids: Vec<&str> = back.iter().map(|s| s.session_id.as_str()).collect();
        assert_eq!(ids, ["3b61d147-77c7-4d71-9108-80a0ee8d8b42", "0123456789ab", "ses_0123456789abAbCdEfGhIjKlMn"], "even a session id with the shape of a Tomo id");
        let mut call = json!({ "method": "space_import", "params": { "kind": "claude", "session_id": "0123456789ab", "folder": "/srv/app" } });
        let before = call.clone();
        strip_ids(&mut call, "studio");
        assert_eq!(call, before);
    }

    fn pane(id: &str, wid: &str) -> Pane {
        serde_json::from_value(json!({
            "id": id, "tab_id": "t", "worktree_id": wid, "title": "", "user_title": null, "cwd": "/", "cols": 80, "rows": 24,
            "pid": null, "live": true, "origin": "live", "exit_code": null, "agent": null, "created_at_ms": 1
        }))
        .unwrap_or_else(|e| panic!("pane fixture: {e}"))
    }

    #[test]
    fn a_clear_of_all_attention_resolves_only_the_items_of_that_machine() {
        let item: AttentionItem = serde_json::from_value(json!({
            "id": "studio/a1", "worktree_id": "studio/w1", "pane_id": null, "level": "attention", "message": "m",
            "created_at_ms": 1, "viewed_at_ms": null, "kind": "waiting", "url": null, "agent_kind": null, "resolved_at_ms": null
        }))
        .unwrap();
        let mut m = Mirror { attention: vec![item], ..Mirror::default() };
        let effects = m.apply(Event::AttentionCleared, 0, |_, _| Relay::Forward);
        assert!(matches!(effects.as_slice(), [Effect::Forward(Event::AttentionResolved { id })] if id == "studio/a1"));
        assert!(m.attention.is_empty());
    }

    #[test]
    fn a_pane_that_exits_stays_with_its_code() {
        let mut m = Mirror { panes: vec![pane("studio/p1", "studio/w1")], ..Mirror::default() };
        m.apply(Event::PaneExited { pane_id: "studio/p1".into(), exit_code: Some(2) }, 0, |_, _| Relay::Forward);
        assert_eq!((m.panes[0].live, m.panes[0].exit_code), (false, Some(2)));
    }

    #[test]
    fn a_tab_change_drops_the_panes_that_left_the_tabs() {
        let mut m = Mirror { panes: vec![pane("studio/p1", "studio/w1"), pane("studio/p2", "studio/w1"), pane("studio/p3", "studio/w2")], ..Mirror::default() };
        let tab: Tab = serde_json::from_value(json!({
            "id": "studio/t1", "worktree_id": "studio/w1", "title": "", "position": 0, "active_pane_id": null, "is_active": true, "pinned": false,
            "layout": { "type": "leaf", "pane_id": "studio/p2" }
        }))
        .unwrap_or_else(|e| panic!("tab fixture: {e}"));
        m.apply(Event::TabsChanged { worktree_id: "studio/w1".into(), tabs: vec![tab] }, 0, |_, _| Relay::Forward);
        let ids: Vec<&str> = m.panes.iter().map(|p| p.id.as_str()).collect();
        assert_eq!(ids, ["studio/p2", "studio/p3"], "p1 left its tab; p3 is in another space");
    }

    #[test]
    fn a_tab_change_updates_the_tab_count_of_the_space() {
        let space: Worktree = serde_json::from_value(json!({
            "id": "studio/w1", "repo_id": "", "kind": "loose", "path": "/x", "name": "x", "branch": null, "head": "",
            "detached": false, "is_main": false, "exists": true, "git": null, "metadata": { "display_name": null, "tags": [] },
            "last_active_ms": null, "first_seen_ms": 1, "archived_at_ms": null, "archiving": false, "tab_count": 0, "pane_count": 0
        }))
        .unwrap_or_else(|e| panic!("worktree fixture: {e}"));
        let mut m = Mirror { worktrees: vec![space], ..Mirror::default() };
        let tab: Tab = serde_json::from_value(json!({
            "id": "studio/t1", "worktree_id": "studio/w1", "title": "", "position": 0, "active_pane_id": null, "is_active": true, "pinned": false,
            "layout": { "type": "leaf", "pane_id": "studio/p1" }
        }))
        .unwrap_or_else(|e| panic!("tab fixture: {e}"));
        let effects = m.apply(Event::TabsChanged { worktree_id: "studio/w1".into(), tabs: vec![tab.clone()] }, 0, |_, _| Relay::Forward);
        assert!(matches!(effects.as_slice(), [Effect::Forward(_), Effect::Worktrees]));
        assert_eq!((m.worktrees[0].tab_count, m.worktrees[0].pane_count), (1, 1));
        let again = m.apply(Event::TabsChanged { worktree_id: "studio/w1".into(), tabs: vec![tab] }, 0, |_, _| Relay::Forward);
        assert_eq!(again.len(), 1, "no new list when the count is the same");
    }

    #[test]
    fn the_settings_of_a_machine_stay_on_that_machine() {
        let mut m = Mirror::default();
        assert!(m.apply(Event::SystemStats { stats: SystemStats::default() }, 0, |_, _| Relay::Forward).is_empty());
        assert!(m.apply(Event::AttentionCleared, 0, |_, _| Relay::Forward).is_empty());
    }
}
