use rio_vt::ansi::CursorShape;
use rio_vt::crosswords::{Crosswords, CrosswordsSize};
use rio_vt::event::{VoidListener, WindowId};
use rio_vt::performer::handler::Processor;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum VtEngine {
    Rio,
    Ghostty,
    Xterm,
}

impl Default for VtEngine {
    fn default() -> Self {
        if cfg!(feature = "ghostty") {
            VtEngine::Ghostty
        } else {
            VtEngine::Rio
        }
    }
}

impl VtEngine {
    pub fn parse(name: &str) -> Option<Self> {
        match name {
            "rio" => Some(VtEngine::Rio),
            "ghostty" => Some(VtEngine::Ghostty),
            "xterm" => Some(VtEngine::Xterm),
            _ => None,
        }
    }

    pub fn name(self) -> &'static str {
        match self {
            VtEngine::Rio => "rio",
            VtEngine::Ghostty => "ghostty",
            VtEngine::Xterm => "xterm",
        }
    }

    pub fn available(self) -> bool {
        !matches!(self, VtEngine::Ghostty) || cfg!(feature = "ghostty")
    }
}

pub trait Screen: Send {
    fn write(&mut self, bytes: &[u8]);
    /// The visible rows, trailing blanks trimmed. Empty from an engine that cannot read back.
    fn rows(&self) -> Vec<String>;
    /// Follows the size of the pane, so the screen matches what the program draws for.
    fn resize(&mut self, cols: u16, rows: u16);
    /// The status reports and the probe answers in the output written since the last call.
    fn take_signals(&mut self) -> Signals {
        Signals::default()
    }
}

#[derive(Debug, Default, PartialEq, Eq)]
pub struct Signals {
    pub replies: Vec<u8>,
    pub reports: Vec<crate::program_status::Report>,
}

pub struct RioScreen {
    grid: Crosswords<VoidListener>,
    processor: Processor,
}

impl RioScreen {
    pub fn new(cols: u16, rows: u16, scrollback: usize) -> Self {
        RioScreen {
            grid: Crosswords::new(CrosswordsSize::new(cols as usize, rows as usize), CursorShape::Block, VoidListener {}, WindowId::from(0u64), 0, scrollback),
            processor: Processor::default(),
        }
    }
}

impl RioScreen {
    fn visible(&self) -> Vec<String> {
        self.grid
            .visible_rows()
            .iter()
            .map(|row| {
                // An untouched cell reads as NUL, which is a blank on screen.
                let line: String = (0..row.len())
                    .map(|c| match row[rio_vt::crosswords::pos::Column(c)].c() {
                        '\0' => ' ',
                        ch => ch,
                    })
                    .collect();
                line.trim_end().to_string()
            })
            .collect()
    }
}

impl Screen for RioScreen {
    fn write(&mut self, bytes: &[u8]) {
        self.processor.advance(&mut self.grid, bytes);
    }

    fn rows(&self) -> Vec<String> {
        self.visible()
    }

    fn resize(&mut self, cols: u16, rows: u16) {
        self.grid.resize(CrosswordsSize::new(cols.max(2) as usize, rows.max(2) as usize));
    }
}

#[cfg(feature = "ghostty")]
pub struct GhosttyScreen {
    term: libghostty_vt::Terminal<'static, 'static>,
    signals: std::sync::Arc<std::sync::Mutex<Signals>>,
}

#[cfg(feature = "ghostty")]
fn report_of(status: libghostty_vt::terminal::ProgramStatus<'_>) -> Option<crate::program_status::Report> {
    use crate::program_status::{Report, Word};
    use libghostty_vt::terminal::ProgramStatusState as S;
    if !status.id().is_empty() {
        return None;
    }
    let word = match status.state().ok()? {
        S::Idle => Word::Idle,
        S::Working => Word::Working,
        S::Done => Word::Done,
        S::Blocked => Word::Blocked,
        S::Error => Word::Error,
        S::Clear => Word::Clear,
        _ => return None,
    };
    let text = |b: &[u8]| String::from_utf8_lossy(b).into_owned();
    Some(Report { word, app: text(status.app()), message: text(status.message()) })
}

#[cfg(feature = "ghostty")]
impl GhosttyScreen {
    pub fn new(cols: u16, rows: u16, scrollback: usize) -> Option<Self> {
        let mut term = libghostty_vt::Terminal::new(cols, rows).ok()?;
        term.set_scrollback_max_lines(Some(scrollback)).ok()?;
        let signals = std::sync::Arc::new(std::sync::Mutex::new(Signals::default()));
        let (replies, reports) = (signals.clone(), signals.clone());
        term.on_pty_write(move |_, bytes| {
            if crate::program_status::is_probe_reply(bytes) {
                replies.lock().unwrap_or_else(|p| p.into_inner()).replies.extend_from_slice(bytes);
            }
        })
        .ok()?
        .on_program_status(move |_, status| {
            if let Some(report) = report_of(status) {
                reports.lock().unwrap_or_else(|p| p.into_inner()).reports.push(report);
            }
        })
        .ok()?;
        Some(GhosttyScreen { term, signals })
    }

    fn visible(&self) -> libghostty_vt::error::Result<Vec<String>> {
        use libghostty_vt::render::{CellIterator, RenderState, RowIterator};
        use libghostty_vt::screen::CellWide;
        let mut state = RenderState::new()?;
        let snapshot = state.update(&self.term)?;
        let mut rows = RowIterator::new()?;
        let mut cells = CellIterator::new()?;
        let mut row_iter = rows.update(&snapshot)?;
        let mut lines = Vec::new();
        let mut grapheme = String::new();
        while let Some(row) = row_iter.next() {
            let mut line = String::new();
            let mut cell_iter = cells.update(row)?;
            while let Some(cell) = cell_iter.next() {
                if matches!(cell.raw_cell()?.wide()?, CellWide::SpacerTail | CellWide::SpacerHead) {
                    continue;
                }
                cell.graphemes_utf8(&mut grapheme)?;
                line.push_str(if grapheme.is_empty() { " " } else { &grapheme });
            }
            lines.push(line.trim_end().to_string());
        }
        Ok(lines)
    }
}

// SAFETY: the wrapper holds a `*mut` into libghostty, which is a state machine with no
// threads of its own. A pane's screen lives behind the daemon's one mutex, so only one thread
// touches it at a time, and it is never shared. `Send` holds; `Sync` would not.
#[cfg(feature = "ghostty")]
unsafe impl Send for GhosttyScreen {}

#[cfg(feature = "ghostty")]
impl Screen for GhosttyScreen {
    fn write(&mut self, bytes: &[u8]) {
        self.term.vt_write(bytes);
    }

    fn rows(&self) -> Vec<String> {
        self.visible().unwrap_or_default()
    }

    fn resize(&mut self, cols: u16, rows: u16) {
        let _ = self.term.resize(cols.max(2), rows.max(2), 0, 0);
    }

    fn take_signals(&mut self) -> Signals {
        std::mem::take(&mut *self.signals.lock().unwrap_or_else(|p| p.into_inner()))
    }
}

pub fn screen_for(engine: VtEngine, cols: u16, rows: u16, scrollback: usize) -> Option<Box<dyn Screen>> {
    match engine {
        VtEngine::Rio => Some(Box::new(RioScreen::new(cols, rows, scrollback))),
        #[cfg(feature = "ghostty")]
        VtEngine::Ghostty => GhosttyScreen::new(cols, rows, scrollback).map(|s| Box::new(s) as Box<dyn Screen>),
        #[cfg(not(feature = "ghostty"))]
        VtEngine::Ghostty => None,
        VtEngine::Xterm => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_engine_is_named_by_the_name_a_person_writes_in_the_config() {
        assert_eq!(VtEngine::parse("rio"), Some(VtEngine::Rio));
        assert_eq!(VtEngine::parse("ghostty"), Some(VtEngine::Ghostty));
        assert_eq!(VtEngine::parse("xterm"), Some(VtEngine::Xterm));
        assert_eq!(VtEngine::parse("nope"), None);
        for e in [VtEngine::Rio, VtEngine::Ghostty, VtEngine::Xterm] {
            assert_eq!(VtEngine::parse(e.name()), Some(e));
        }
        assert_eq!(VtEngine::default(), if cfg!(feature = "ghostty") { VtEngine::Ghostty } else { VtEngine::Rio });
    }

    #[test]
    fn rio_puts_text_where_a_terminal_would() {
        let mut s = RioScreen::new(20, 4, 100);
        s.write(b"hello");
        assert_eq!(s.visible()[0], "hello");
        s.write(b"\r\nsecond");
        assert_eq!(s.visible()[1], "second");
    }

    #[test]
    fn rio_keeps_colour_out_of_the_text() {
        let mut s = RioScreen::new(20, 4, 100);
        s.write(b"\x1b[31mred\x1b[0m");
        assert_eq!(s.visible()[0], "red");
    }

    #[test]
    fn rio_follows_the_cursor_where_it_is_sent() {
        let mut s = RioScreen::new(20, 4, 100);
        s.write(b"\x1b[3;5Hthere");
        assert_eq!(s.visible()[2], "    there");
    }

    #[test]
    fn rio_follows_a_resize() {
        let mut s = RioScreen::new(20, 4, 100);
        s.resize(30, 6);
        assert_eq!(s.visible().len(), 6);
        s.write(b"\x1b[6;25Hend");
        assert_eq!(s.visible()[5], format!("{}end", " ".repeat(24)));
    }

    #[cfg(feature = "ghostty")]
    #[test]
    fn ghostty_reads_the_screen_as_rio_does() {
        let mut s = GhosttyScreen::new(20, 4, 100).unwrap();
        s.write(b"hello\r\n\x1b[31mred\x1b[0m \xe6\x97\xa5\xe6\x9c\xac!");
        s.write(b"\x1b[4;5Hthere");
        assert_eq!(s.rows(), ["hello", "red \u{65e5}\u{672c}!", "", "    there"]);
        s.resize(30, 6);
        s.write(b"\x1b[6;25Hend");
        assert_eq!(s.rows().len(), 6);
        assert_eq!(s.rows()[5], format!("{}end", " ".repeat(24)));
    }

    #[cfg(feature = "ghostty")]
    #[test]
    fn ghostty_answers_the_status_probe_and_keeps_the_reports() {
        use crate::program_status::{Report, Word};
        let mut s = GhosttyScreen::new(80, 24, 100).unwrap();
        s.write(b"\x1b]7501;?\x1b\\\x1b[c\x1b[6n");
        s.write(b"\x1b]7501;state=working:app=claude-code:msg=QnVpbGRpbmc=\x1b\\");
        s.write(b"\x1b]7501;state=blocked:id=build/test\x1b\\");
        let signals = s.take_signals();
        assert!(signals.replies.starts_with(b"\x1b]7501;?:states="), "{:?}", String::from_utf8_lossy(&signals.replies));
        assert!(!signals.replies.windows(2).any(|w| w == b"\x1b["), "only the probe is answered");
        assert_eq!(signals.reports, [Report { word: Word::Working, app: "claude-code".into(), message: "Building".into() }]);
        assert_eq!(s.take_signals(), Signals::default());
    }

    #[test]
    fn the_client_engine_keeps_no_screen_in_the_daemon() {
        assert!(screen_for(VtEngine::Xterm, 80, 24, 100).is_none());
        assert!(screen_for(VtEngine::Rio, 80, 24, 100).is_some());
        assert!(VtEngine::Xterm.available());
        assert_eq!(VtEngine::Ghostty.available(), cfg!(feature = "ghostty"));
    }
}
