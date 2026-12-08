//! Messages between agents: on this machine, to a machine that this Tomo dials, and back to the machine that dialed
//! this one. See docs/messages.md.

use crate::daemon::{err, ok, Daemon, Inner};
use crate::machines;
use serde_json::json;
use serde_json::Value;
use std::sync::Arc;
use tomo_proto::{AgentState, Call, ErrorCode, Event, Frame, Id, MessageFrom, RpcError, MACHINE_SEP};

#[derive(Debug, PartialEq, Eq)]
enum Target {
    Here(String),
    Machine { name: String, rest: String },
    Peer { host: String, rest: String },
}

fn target(to: &str, machines: &[String], peers: &[String]) -> Target {
    match to.split_once(MACHINE_SEP) {
        Some((name, rest)) if machines.iter().any(|m| m == name) => Target::Machine { name: name.into(), rest: rest.into() },
        Some((host, rest)) if peers.iter().any(|p| p == host) => Target::Peer { host: host.into(), rest: rest.into() },
        _ => Target::Here(to.into()),
    }
}

fn agent_pane(to: &str, spaces: &[(Id, String)], agents: &[(Id, Id)]) -> Result<Id, String> {
    if agents.iter().any(|(pane, _)| pane == to) {
        return Ok(to.into());
    }
    let named: Vec<&Id> = spaces.iter().filter(|(id, name)| id == to || name.eq_ignore_ascii_case(to)).map(|(id, _)| id).collect();
    let space = match named.as_slice() {
        [one] => *one,
        [] => return Err(nothing_called(to)),
        many => return Err(format!("{} spaces are called {to}; give an id: {}", many.len(), joined(many))),
    };
    let panes: Vec<&Id> = agents.iter().filter(|(_, worktree)| worktree == space).map(|(pane, _)| pane).collect();
    match panes.as_slice() {
        [one] => Ok((*one).clone()),
        [] => Err(format!("no agent runs in {to}; start one with tomo agent spawn")),
        many => Err(format!("{} agents run in {to}; give a pane id: {}", many.len(), joined(many))),
    }
}

fn nothing_called(to: &str) -> String {
    match to.split_once(MACHINE_SEP) {
        Some((prefix, _)) => format!("no space or agent pane is called {to}, and {prefix} is no machine of this Tomo and no machine that is connected to it"),
        None => format!("no space or agent pane is called {to}"),
    }
}

fn joined(ids: &[&Id]) -> String {
    ids.iter().map(|id| id.as_str()).collect::<Vec<_>>().join(", ")
}

fn framed(text: &str, from: Option<&MessageFrom>) -> String {
    let head = match from {
        Some(f) => format!("[tomo message from {}. Reply with: tomo message {} \"<text>\"]", f.space, f.reply_to),
        None => "[tomo message, with no reply address]".to_string(),
    };
    format!("{head}\n{text}")
}

fn qualified(from: MessageFrom, machine: &str) -> MessageFrom {
    MessageFrom { reply_to: format!("{machine}{MACHINE_SEP}{}", from.reply_to), ..from }
}

fn spaces(inner: &Inner) -> Vec<(Id, String)> {
    Daemon::worktree_views(inner).into_iter().filter(|w| w.archived_at_ms.is_none()).map(|w| (w.id, w.name)).collect()
}

fn live_agents(inner: &Inner) -> Vec<(Id, Id)> {
    inner.agents.values().filter(|a| a.state != AgentState::Exited).map(|a| (a.pane_id.clone(), a.worktree_id.clone())).collect()
}

fn peer_hosts(inner: &Inner) -> Vec<String> {
    inner.clients.values().filter(|c| c.is_peer()).filter_map(|c| c.peer_host.clone()).collect()
}

/// A redial leaves the old line of the host here until its silence runs out, and client ids only go up.
fn newest_line_of<'a>(inner: &'a Inner, host: &str) -> Option<&'a crate::daemon::Client> {
    inner.clients.iter().filter(|(_, c)| c.is_peer() && c.peer_host.as_deref() == Some(host)).max_by_key(|(id, _)| **id).map(|(_, c)| c)
}

fn sender(inner: &Inner, client_id: u64) -> Option<MessageFrom> {
    let pane = inner.clients.get(&client_id)?.pane.clone()?;
    let worktree_id = &inner.panes.get(&pane)?.row.worktree_id;
    let space = spaces(inner).into_iter().find(|(id, _)| id == worktree_id).map(|(_, name)| name)?;
    Some(MessageFrom { reply_to: pane, space })
}

fn deliver(daemon: &Arc<Daemon>, inner: &mut Inner, to: &str, text: &str, from: Option<&MessageFrom>) -> Result<Id, RpcError> {
    let pane = agent_pane(to, &spaces(inner), &live_agents(inner)).map_err(|m| err(ErrorCode::NotFound, m))?;
    daemon.paste_to_agent(inner, &pane, &framed(text, from))?;
    Ok(pane)
}

pub async fn send(daemon: &Arc<Daemon>, client_id: u64, to: String, text: String) -> Result<Value, RpcError> {
    let (peer, target, from) = {
        let inner = daemon.lock();
        let peer = inner.clients.get(&client_id).is_some_and(|c| c.is_peer());
        (peer, target(&to, &inner.remotes.keys().cloned().collect::<Vec<_>>(), &peer_hosts(&inner)), sender(&inner, client_id))
    };
    if peer {
        return Err(err(ErrorCode::BadRequest, "a peer machine sends peer_message, not message_send"));
    }
    if text.trim().is_empty() {
        return Err(err(ErrorCode::BadRequest, "a message needs text"));
    }
    match target {
        Target::Here(to) => {
            let pane = deliver(daemon, &mut daemon.lock(), &to, &text, from.as_ref())?;
            ok(json!({ "pane_id": pane }))
        }
        Target::Machine { name, rest } => {
            let call = serde_json::to_value(Call::PeerMessage { to: rest, text, from }).map_err(|e| err(ErrorCode::Internal, e.to_string()))?;
            machines::answer(machines::send(daemon, client_id, &name, call)).await
        }
        Target::Peer { host, rest } => {
            let inner = daemon.lock();
            let line = newest_line_of(&inner, &host).ok_or_else(|| err(ErrorCode::Io, format!("{host} is not connected")))?;
            let frame = Frame::Event { seq: 0, event: Event::PeerMessage { to: rest, text, from } };
            line.send(serde_json::to_string(&frame).map_err(|e| err(ErrorCode::Internal, e.to_string()))?);
            ok(json!({ "pane_id": null }))
        }
    }
}

pub fn receive(daemon: &Arc<Daemon>, client_id: u64, to: String, text: String, from: Option<MessageFrom>) -> Result<Value, RpcError> {
    let mut inner = daemon.lock();
    let host = match inner.clients.get(&client_id) {
        Some(c) if c.is_peer() => c.peer_host.clone(),
        _ => return Err(err(ErrorCode::BadRequest, "only the line of another machine sends peer_message")),
    };
    let from = host.and_then(|host| from.map(|f| qualified(f, &host)));
    let pane = deliver(daemon, &mut inner, &to, &text, from.as_ref())?;
    ok(json!({ "pane_id": pane }))
}

pub fn deliver_or_bounce(daemon: &Arc<Daemon>, inner: &mut Inner, machine: &str, to: String, text: String, from: Option<MessageFrom>) {
    let reply_to = from.as_ref().map(|f| f.reply_to.clone());
    let Err(e) = deliver(daemon, inner, &to, &text, from.map(|f| qualified(f, machine)).as_ref()) else { return };
    tracing::warn!("message from {machine} to {to} not delivered: {}", e.message);
    if let Some(reply_to) = reply_to {
        let text = format!("Tomo on {} could not deliver your message to {to}: {}", machines::host_name(), e.message);
        machines::send_unanswered(inner, machine, &Call::PeerMessage { to: reply_to, text, from: None });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::daemon::{Client, Out, Source};

    fn ids(pairs: &[(&str, &str)]) -> Vec<(Id, Id)> {
        pairs.iter().map(|(a, b)| (a.to_string(), b.to_string())).collect()
    }

    #[test]
    fn an_address_names_a_machine_a_peer_or_this_machine() {
        let machines = vec!["preservation".to_string()];
        let peers = vec!["studio".to_string()];
        assert_eq!(target("preservation/client", &machines, &peers), Target::Machine { name: "preservation".into(), rest: "client".into() });
        assert_eq!(target("studio/0123456789ab", &machines, &peers), Target::Peer { host: "studio".into(), rest: "0123456789ab".into() });
        assert_eq!(target("client", &machines, &peers), Target::Here("client".into()));
        assert_eq!(target("a/b", &machines, &peers), Target::Here("a/b".into()), "a name with a slash that names no machine stays here");
    }

    #[test]
    fn a_space_with_one_agent_takes_the_message() {
        let spaces = ids(&[("w1", "Client"), ("w2", "docs")]);
        let agents = ids(&[("p1", "w1")]);
        assert_eq!(agent_pane("client", &spaces, &agents), Ok("p1".into()), "the name in any case");
        assert_eq!(agent_pane("w1", &spaces, &agents), Ok("p1".into()), "the id of the space");
        assert_eq!(agent_pane("p1", &spaces, &agents), Ok("p1".into()), "the pane itself");
    }

    #[test]
    fn a_space_without_exactly_one_agent_refuses() {
        let spaces = ids(&[("w1", "client"), ("w2", "docs"), ("w3", "twin"), ("w4", "twin")]);
        let agents = ids(&[("p1", "w1"), ("p2", "w1")]);
        assert_eq!(agent_pane("client", &spaces, &agents), Err("2 agents run in client; give a pane id: p1, p2".into()));
        assert_eq!(agent_pane("docs", &spaces, &agents), Err("no agent runs in docs; start one with tomo agent spawn".into()));
        assert_eq!(agent_pane("twin", &spaces, &agents), Err("2 spaces are called twin; give an id: w3, w4".into()));
        assert_eq!(agent_pane("nope", &spaces, &agents), Err("no space or agent pane is called nope".into()));
        assert_eq!(
            agent_pane("mac/0123456789ab", &spaces, &agents),
            Err("no space or agent pane is called mac/0123456789ab, and mac is no machine of this Tomo and no machine that is connected to it".into())
        );
    }

    #[test]
    fn the_header_names_the_sender_and_the_reply() {
        let from = MessageFrom { reply_to: "studio/0123456789ab".into(), space: "bug hunt".into() };
        assert_eq!(framed("hi", Some(&from)), "[tomo message from bug hunt. Reply with: tomo message studio/0123456789ab \"<text>\"]\nhi");
        assert_eq!(framed("hi", None), "[tomo message, with no reply address]\nhi");
    }

    fn test_daemon(name: &str) -> (Arc<Daemon>, std::path::PathBuf) {
        let dir = std::path::PathBuf::from(format!("/tmp/tomo-messages-test-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("data")).unwrap();
        let daemon = Daemon::new(crate::config::Paths::new(dir.join("data")), crate::daemon::tests::no_seams(), Box::new(())).unwrap();
        (daemon, dir)
    }

    fn client(daemon: &Daemon, id: u64, peer_host: Option<&str>) -> tokio::sync::mpsc::UnboundedReceiver<Out> {
        let (tx, rx) = tokio::sync::mpsc::unbounded_channel();
        let mut c = Client::new(tx);
        if let Some(host) = peer_host {
            c.source = Source::Peer;
            c.peer_host = Some(host.into());
        }
        daemon.lock().clients.insert(id, c);
        rx
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_reply_to_the_machine_that_dialed_goes_to_its_line_as_an_event() {
        let (daemon, dir) = test_daemon("peer");
        let mut mac = client(&daemon, 1, Some("mac"));
        let _cli = client(&daemon, 2, None);
        assert_eq!(send(&daemon, 2, "mac/0123456789ab".into(), "done".into()).await.unwrap(), json!({ "pane_id": null }));
        let frame: Frame = serde_json::from_str(&mac.try_recv().unwrap().into_line().unwrap()).unwrap();
        let Frame::Event { event: Event::PeerMessage { to, text, from }, .. } = frame else { panic!("{frame:?}") };
        assert_eq!((to.as_str(), text.as_str(), from), ("0123456789ab", "done", None));
        daemon.shutdown();
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_reply_goes_to_the_newest_line_of_its_host() {
        let (daemon, dir) = test_daemon("redial");
        let mut old = client(&daemon, 1, Some("mac"));
        let mut new = client(&daemon, 9, Some("mac"));
        let _cli = client(&daemon, 2, None);
        send(&daemon, 2, "mac/0123456789ab".into(), "done".into()).await.unwrap();
        assert!(old.try_recv().is_err(), "the line before the redial");
        assert!(new.try_recv().is_ok());
        daemon.shutdown();
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn only_a_peer_line_delivers_and_a_peer_line_does_not_send() {
        let (daemon, dir) = test_daemon("roles");
        let _mac = client(&daemon, 1, Some("mac"));
        let _cli = client(&daemon, 2, None);
        let refused = receive(&daemon, 2, "x".into(), "hi".into(), None).unwrap_err();
        assert_eq!(refused.code, ErrorCode::BadRequest);
        let refused = send(&daemon, 1, "x".into(), "hi".into()).await.unwrap_err();
        assert_eq!(refused.code, ErrorCode::BadRequest);
        let missing = receive(&daemon, 1, "x".into(), "hi".into(), None).unwrap_err();
        assert_eq!(missing.code, ErrorCode::NotFound);
        let blank = send(&daemon, 2, "x".into(), " \n".into()).await.unwrap_err();
        assert_eq!(blank.code, ErrorCode::BadRequest);
        daemon.shutdown();
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_message_to_a_host_that_is_not_connected_fails() {
        let (daemon, dir) = test_daemon("gone");
        let _cli = client(&daemon, 2, None);
        let missing = send(&daemon, 2, "mac/0123456789ab".into(), "hi".into()).await.unwrap_err();
        assert_eq!(missing.code, ErrorCode::NotFound, "with no peer named mac, the address is a space here");
        daemon.shutdown();
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_reply_address_gets_the_machine_in_front() {
        let from = MessageFrom { reply_to: "0123456789ab".into(), space: "client".into() };
        assert_eq!(qualified(from, "preservation").reply_to, "preservation/0123456789ab");
    }
}
