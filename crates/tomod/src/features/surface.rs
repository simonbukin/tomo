//! Panes with no PTY. An editor pane is the only kind today: the GUI draws it.

use crate::daemon::{err, new_id, Daemon, Inner, PaneState};
use crate::events;
use crate::pty::Scrollback;
use crate::store::PaneRow;
use anyhow::Result;
use std::path::PathBuf;
use tomo_proto::{now_ms, EditorTarget, ErrorCode, HookPane, Id, PaneKind, PaneOrigin, RpcError};

pub(crate) fn editor_row(tab_id: &str, worktree_id: &str, cwd: PathBuf, target: EditorTarget) -> PaneRow {
    PaneRow {
        id: new_id(),
        tab_id: tab_id.to_string(),
        worktree_id: worktree_id.to_string(),
        user_title: None,
        cwd,
        cols: 0,
        rows: 0,
        agent_kind: None,
        session_ref: None,
        created_at_ms: now_ms(),
        kind: PaneKind::Editor,
        editor: Some(target),
        sleep: None,
        keep_awake: false,
    }
}

impl Daemon {
    /// Stores a pane that has no PTY and announces it to the hooks. The caller places it in a layout.
    pub(crate) fn insert_surface_pane(inner: &mut Inner, row: PaneRow) -> Result<Id> {
        let id = row.id.clone();
        inner.store.pane_upsert(&row)?;
        let hook_pane = HookPane { id: row.id.clone(), tab_id: row.tab_id.clone(), cwd: row.cwd.clone() };
        let worktree_id = row.worktree_id.clone();
        inner.panes.insert(
            id.clone(),
            PaneState {
                row,
                pty: None,
                origin: PaneOrigin::Live,
                exit_code: None,
                process_title: None,
                process_cmd: None,
                stop_intent: false,
                hook_exit: None,
                size_gen: 0,
                repaint_pending: false,
                pending_line: None,
                last_output_ms: 0,
                scrollback: Scrollback::default(),
                screen: None,
                source: None,
                sleep: Default::default(),
            },
        );
        let mut ev = events::envelope(inner, "pane.created", Some(&worktree_id));
        ev.pane = Some(hook_pane);
        inner.hook_queue.push(ev);
        Ok(id)
    }

    /// The tab for a new surface pane: `tab_id` when given, else a new tab named `title`.
    pub(crate) fn surface_tab(inner: &mut Inner, worktree_id: &str, tab_id: Option<Id>, title: &str) -> Result<Id, RpcError> {
        match tab_id {
            Some(t) if inner.tabs.contains_key(&t) => Ok(t),
            Some(_) => Err(err(ErrorCode::NotFound, "tab not found")),
            None => {
                let tab = Self::create_tab(inner, worktree_id, Some(title.to_string()));
                for t in inner.tabs.values().filter(|t| t.worktree_id == worktree_id && t.id != tab.id).cloned().collect::<Vec<_>>() {
                    let _ = inner.store.tab_upsert(&t);
                }
                Ok(tab.id)
            }
        }
    }
}
