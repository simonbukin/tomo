use serde_json::Value;
use tomo_proto::AgentState;

pub const GAP_MS: u64 = 10 * 60 * 1000;
const SCREEN_ROWS: usize = 40;
const ROW_CHARS: usize = 160;
const NAME_CHARS: usize = 40;

pub const ICONS: &[&str] = &[
    "rocket", "code", "terminal", "bug", "flask-conical", "test-tube", "microscope", "book-open", "notebook-pen", "file-text",
    "scroll-text", "clipboard-list", "list-checks", "palette", "brush", "pen-tool", "image", "camera", "film", "music",
    "layout-dashboard", "chart-line", "chart-bar", "table", "gauge", "activity", "server", "database", "hard-drive", "container",
    "cloud", "globe", "network", "webhook", "plug", "cable", "link", "wifi", "radar", "shield",
    "lock", "key-round", "cpu", "box", "package", "layers", "workflow", "git-branch", "git-pull-request", "wrench",
    "hammer", "cog", "scissors", "trash", "refresh-cw", "clock", "timer", "calendar", "zap", "flame",
    "sparkles", "lightbulb", "brain", "bot", "message-square", "mail", "send", "inbox", "bell", "users",
    "user", "credit-card", "shopping-cart", "receipt", "briefcase", "building", "house", "graduation-cap", "languages", "type",
    "search", "folder", "map", "compass", "target", "flag", "trophy", "star", "heart", "puzzle",
    "gamepad-2", "dice-5", "ghost", "smartphone", "monitor", "keyboard", "mouse-pointer-click", "telescope", "leaf", "tree-pine",
    "mountain", "sun", "moon", "coffee", "pizza", "cat", "dog", "bird", "fish", "car",
    "plane", "ship", "train-front", "anchor",
];

/// What this addon last wrote for a space, and when it last asked.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Record {
    pub name: Option<String>,
    pub icon: Option<String>,
    pub at_ms: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Free {
    pub name: bool,
    pub icon: bool,
}

impl Free {
    pub fn any(self) -> bool {
        self.name || self.icon
    }
}

pub fn free(display_name: Option<&str>, icon: Option<&str>, record: Option<&Record>) -> Free {
    let unset_or_ours = |now: Option<&str>, ours: Option<&str>| now.is_none() || now == ours;
    Free {
        name: unset_or_ours(display_name, record.and_then(|r| r.name.as_deref())),
        icon: unset_or_ours(icon, record.and_then(|r| r.icon.as_deref())),
    }
}

pub fn due(now_ms: u64, state: AgentState, agent_changed_ms: u64, record: Option<&Record>) -> bool {
    let turn_over = matches!(state, AgentState::Done | AgentState::Idle);
    turn_over && record.is_none_or(|r| agent_changed_ms > r.at_ms && now_ms.saturating_sub(r.at_ms) >= GAP_MS)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Context {
    pub name: String,
    pub name_is_ours: bool,
    pub icon: Option<String>,
    pub folder: String,
    pub branch: Option<String>,
    pub agent: String,
    pub title: Option<String>,
    pub screen: Vec<String>,
}

pub fn system_prompt() -> String {
    format!(
        "You label workspaces in a terminal app. A workspace holds one coding agent session. \
         Reply with one JSON object and nothing else: {{\"name\": \"...\", \"icon\": \"...\"}}.\n\
         name: 1 to 3 lowercase words that say what the work is about, like a folder label: \"flaky login test\", \"pricing page\", \"tomo messages\". \
         No punctuation. When the current name still fits the work, return it unchanged.\n\
         icon: the one name from this list that fits the work best: {}.",
        ICONS.join(", ")
    )
}

pub fn prompt(c: &Context) -> String {
    let screen = c.screen.iter().filter(|r| !r.trim().is_empty()).rev().take(SCREEN_ROWS).collect::<Vec<_>>().into_iter().rev();
    let screen: Vec<String> = screen.map(|r| r.trim_end().chars().take(ROW_CHARS).collect()).collect();
    let lines = [
        Some(format!("Current name: {}{}", c.name, if c.name_is_ours { "" } else { " (from the folder)" })),
        Some(format!("Current icon: {}", c.icon.as_deref().unwrap_or("none"))),
        Some(format!("Folder: {}", c.folder)),
        c.branch.as_ref().map(|b| format!("Branch: {b}")),
        Some(format!("Agent: {}", c.agent)),
        c.title.as_ref().map(|t| format!("Terminal title: {t}")),
        Some(format!("Latest screen of the agent:\n{}", screen.join("\n"))),
    ];
    lines.into_iter().flatten().collect::<Vec<_>>().join("\n")
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Named {
    pub name: String,
    pub icon: Option<String>,
}

/// `stdout` is the `--output-format json` envelope of `claude -p`. Its `result` holds the model's reply, which can
/// come in a code fence.
pub fn parse(stdout: &str) -> Option<Named> {
    let envelope: Value = serde_json::from_str(stdout.trim()).ok()?;
    let reply = envelope.get("result")?.as_str()?;
    let object = &reply[reply.find('{')?..=reply.rfind('}')?];
    let v: Value = serde_json::from_str(object).ok()?;
    let name = clean_name(v.get("name")?.as_str()?)?;
    let icon = v.get("icon").and_then(Value::as_str).map(str::trim).filter(|i| ICONS.contains(i)).map(str::to_string);
    Some(Named { name, icon })
}

fn clean_name(raw: &str) -> Option<String> {
    let words: Vec<&str> = raw.split_whitespace().collect();
    let name = words.join(" ").trim_matches(|c: char| c == '"' || c == '\'' || c == '.').to_string();
    let fits = !name.is_empty() && name.chars().count() <= NAME_CHARS && !name.chars().any(char::is_control);
    fits.then_some(name)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ours(name: &str, icon: &str) -> Record {
        Record { name: Some(name.into()), icon: Some(icon.into()), at_ms: 0 }
    }

    #[test]
    fn a_name_or_icon_that_the_person_set_stays_theirs() {
        assert_eq!(free(None, None, None), Free { name: true, icon: true }, "nothing set yet");
        assert_eq!(free(Some("mine"), None, None), Free { name: false, icon: true }, "a name the person typed");
        let record = ours("pricing page", "globe");
        assert_eq!(free(Some("pricing page"), Some("globe"), Some(&record)), Free { name: true, icon: true }, "still what this addon wrote");
        assert_eq!(free(Some("checkout"), Some("globe"), Some(&record)), Free { name: false, icon: true }, "renamed since");
        assert_eq!(free(Some("checkout"), Some("rocket"), Some(&record)), Free { name: false, icon: false });
        assert!(!free(Some("checkout"), Some("rocket"), Some(&record)).any());
    }

    #[test]
    fn a_space_is_due_after_a_finished_turn_and_the_gap() {
        assert!(due(5, AgentState::Done, 4, None), "the first finished turn");
        assert!(!due(5, AgentState::Working, 4, None), "a turn still runs");
        assert!(!due(5, AgentState::Waiting, 4, None), "the agent waits for the person");
        let record = Record { at_ms: 1_000, ..Record::default() };
        assert!(!due(1_000 + GAP_MS, AgentState::Idle, 900, Some(&record)), "no new turn since the last ask");
        assert!(!due(1_000 + GAP_MS - 1, AgentState::Idle, 2_000, Some(&record)), "inside the gap");
        assert!(due(1_000 + GAP_MS, AgentState::Idle, 2_000, Some(&record)));
    }

    fn context() -> Context {
        Context {
            name: "home".into(),
            name_is_ours: false,
            icon: None,
            folder: "tomo".into(),
            branch: Some("simon/space-autoname".into()),
            agent: "claude".into(),
            title: Some("✳ Name spaces with Haiku".into()),
            screen: vec!["".into(), "> make the space names follow the work   ".into(), "  ".into(), "⏺ Done.".into()],
        }
    }

    #[test]
    fn the_prompt_carries_the_title_the_branch_and_the_last_screen_rows() {
        assert_eq!(
            prompt(&context()),
            "Current name: home (from the folder)\nCurrent icon: none\nFolder: tomo\nBranch: simon/space-autoname\nAgent: claude\n\
             Terminal title: ✳ Name spaces with Haiku\nLatest screen of the agent:\n> make the space names follow the work\n⏺ Done."
        );
        let long = Context { screen: (0..100).map(|i| format!("row {i} {}", "x".repeat(300))).collect(), branch: None, title: None, ..context() };
        let text = prompt(&long);
        assert!(!text.contains("row 59 ") && text.contains("row 60 ") && text.contains("row 99 "), "the last 40 rows");
        assert!(text.lines().all(|l| l.chars().count() <= ROW_CHARS), "rows are cut");
        assert!(!text.contains("Branch:") && !text.contains("Terminal title:"));
    }

    fn envelope(reply: &str) -> String {
        serde_json::json!({ "type": "result", "result": reply }).to_string()
    }

    #[test]
    fn a_reply_gives_a_clean_name_and_a_listed_icon() {
        assert_eq!(parse(&envelope(r#"{"name": "flaky login test", "icon": "bug"}"#)), Some(Named { name: "flaky login test".into(), icon: Some("bug".into()) }));
        assert_eq!(
            parse(&envelope("```json\n{\"name\": \"  pricing   page. \", \"icon\": \"not-an-icon\"}\n```")),
            Some(Named { name: "pricing page".into(), icon: None }),
            "a fence, odd spaces, and an icon off the list"
        );
        assert_eq!(parse(&envelope(r#"{"name": "", "icon": "bug"}"#)), None);
        assert_eq!(parse(&envelope(&format!(r#"{{"name": "{}"}}"#, "x".repeat(41)))), None);
        assert_eq!(parse(&envelope("I cannot tell.")), None);
        assert_eq!(parse("not json"), None);
    }

    #[test]
    fn the_system_prompt_lists_every_icon_once() {
        let unique: std::collections::HashSet<_> = ICONS.iter().collect();
        assert_eq!(unique.len(), ICONS.len());
        assert!(system_prompt().contains("train-front, anchor."));
    }
}
