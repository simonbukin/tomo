//! OSC 7501, the Program Status Protocol: a program in a pane says what it is doing.

use tomo_proto::{AgentKind, AgentState};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Word {
    Idle,
    Working,
    Done,
    Blocked,
    Error,
    Clear,
}

/// One report about the program as a whole. Reports about parts of it (an `id`) are not kept.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Report {
    pub word: Word,
    pub app: String,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Status {
    pub kind: AgentKind,
    pub state: AgentState,
    pub message: Option<String>,
}

const MESSAGE_CHARS: usize = 200;

fn is_control_or_bidi(c: char) -> bool {
    c.is_control() || matches!(c, '\u{200B}'..='\u{200F}' | '\u{202A}'..='\u{202E}' | '\u{2066}'..='\u{2069}' | '\u{FEFF}')
}

pub(crate) fn display_line(message: &str) -> Option<String> {
    let text: String = message.chars().filter(|c| !is_control_or_bidi(*c)).take(MESSAGE_CHARS).collect();
    Some(text.trim().to_string()).filter(|t| !t.is_empty())
}

/// What a report means for the pane's agent. `known` is the agent the pane already has, for a program that does not
/// name itself. A report that names an app Tomo does not know is another program, such as a build after the agent
/// exited, and does not count.
pub fn status(report: &Report, known: Option<AgentKind>) -> Option<Status> {
    let kind = crate::providers::by_status_app(&report.app).or(known.filter(|_| report.app.is_empty()))?;
    let state = match report.word {
        Word::Idle | Word::Clear => AgentState::Idle,
        Word::Working => AgentState::Working,
        Word::Done => AgentState::Done,
        Word::Blocked | Word::Error => AgentState::Waiting,
    };
    Some(Status { kind, state, message: display_line(&report.message) })
}

/// A reply the screen writes back to the program. Only the answer to the 7501 support probe goes back: the client
/// still answers every other terminal query, and two answers would reach the program as typed text.
pub fn is_probe_reply(bytes: &[u8]) -> bool {
    bytes.starts_with(b"\x1b]7501;?")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn report(word: Word, app: &str, message: &str) -> Report {
        Report { word, app: app.into(), message: message.into() }
    }

    #[test]
    fn claude_code_names_itself_and_its_turn_maps_to_agent_states() {
        let states: Vec<_> = [Word::Idle, Word::Working, Word::Done, Word::Blocked, Word::Error, Word::Clear]
            .into_iter()
            .map(|w| status(&report(w, "claude-code", ""), None).unwrap())
            .map(|s| (s.kind, s.state))
            .collect();
        let claude = AgentKind::Claude;
        assert_eq!(
            states,
            [
                (claude, AgentState::Idle),
                (claude, AgentState::Working),
                (claude, AgentState::Done),
                (claude, AgentState::Waiting),
                (claude, AgentState::Waiting),
                (claude, AgentState::Idle),
            ]
        );
    }

    #[test]
    fn a_report_without_an_app_counts_for_the_agent_the_pane_has_and_another_app_never_does() {
        assert_eq!(status(&report(Word::Working, "amp", ""), None), None);
        assert_eq!(status(&report(Word::Working, "cargo", ""), Some(AgentKind::Claude)), None, "a build after the agent exited");
        assert_eq!(status(&report(Word::Working, "", ""), Some(AgentKind::Codex)).map(|s| s.kind), Some(AgentKind::Codex));
        assert_eq!(status(&report(Word::Working, "opencode", ""), Some(AgentKind::Codex)).map(|s| s.kind), Some(AgentKind::OpenCode));
    }

    #[test]
    fn a_message_loses_hidden_characters_and_stays_one_short_line() {
        let shown = |m: &str| status(&report(Word::Blocked, "pi", m), None).unwrap().message;
        assert_eq!(shown("Apply \u{202E}these\nchanges?\u{7}"), Some("Apply thesechanges?".to_string()));
        assert_eq!(shown("  \u{200B} "), None);
        assert_eq!(shown(&"x".repeat(500)).map(|m| m.len()), Some(MESSAGE_CHARS));
    }

    #[test]
    fn only_the_probe_answer_goes_back_to_the_program() {
        assert!(is_probe_reply(b"\x1b]7501;?:states=idle,working\x1b\\"));
        assert!(!is_probe_reply(b"\x1b[?62;22c"));
        assert!(!is_probe_reply(b"\x1b[12;40R"));
    }
}
