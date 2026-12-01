#[cfg(feature = "rio")]
use rio_vt::ansi::CursorShape;
#[cfg(feature = "rio")]
use rio_vt::crosswords::{Crosswords, CrosswordsSize};
#[cfg(feature = "rio")]
use rio_vt::event::{VoidListener, WindowId};
#[cfg(feature = "rio")]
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
        } else if cfg!(feature = "rio") {
            VtEngine::Rio
        } else {
            VtEngine::Xterm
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
        match self {
            VtEngine::Rio => cfg!(feature = "rio"),
            VtEngine::Ghostty => cfg!(feature = "ghostty"),
            VtEngine::Xterm => true,
        }
    }
}

pub trait Screen: Send {
    fn write(&mut self, bytes: &[u8]);
    /// The visible rows, trailing blanks trimmed. Empty from an engine that cannot read back.
    fn rows(&self) -> Vec<String>;
    /// Follows the size of the pane, so the screen matches what the program draws for.
    fn resize(&mut self, cols: u16, rows: u16);
    fn take_signals(&mut self) -> Signals {
        Signals::default()
    }
    /// Bytes that draw this screen, its history, and its modes in an empty terminal of the same size. `None` from an
    /// engine that cannot write its screen back out.
    fn paint(&mut self) -> Option<Vec<u8>> {
        None
    }
    fn save(&self) -> Option<Vec<u8>> {
        None
    }
    fn load(&mut self, _saved: &[u8]) -> bool {
        false
    }
}

#[derive(Debug, Default, PartialEq, Eq)]
pub struct Signals {
    pub replies: Vec<u8>,
    pub reports: Vec<crate::program_status::Report>,
    /// Desktop notifications (OSC 9 and OSC 777), as one line each.
    pub notices: Vec<String>,
}

#[cfg(feature = "rio")]
pub struct RioScreen {
    grid: Crosswords<VoidListener>,
    processor: Processor,
}

#[cfg(feature = "rio")]
impl RioScreen {
    pub fn new(cols: u16, rows: u16, scrollback: usize) -> Self {
        RioScreen {
            grid: Crosswords::new(CrosswordsSize::new(cols as usize, rows as usize), CursorShape::Block, VoidListener {}, WindowId::from(0u64), 0, scrollback),
            processor: Processor::default(),
        }
    }
}

#[cfg(feature = "rio")]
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

#[cfg(feature = "rio")]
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
    scrollback: usize,
}

#[cfg(feature = "ghostty")]
const HOME: &[u8] = b"\x1b[H";

/// Enough for any escape sequence a program sends in pieces, such as a long OSC 52 copy.
#[cfg(feature = "ghostty")]
const CONTINUATION_BYTES: usize = 64 * 1024;

/// The screen, its history, and every mode. A line the terminal wrapped stays one line, so a client wraps it again
/// at its own width. Not the palette, which belongs to the client's theme, and not the tab
/// stops: Ghostty writes all of them even when they are the defaults, and programs almost never change them.
///
/// No trim: a trimmed paint drops the blank rows under the last text, so the client puts that text on its bottom row,
/// rows lower than the program thinks. Every relative move of the program then lands too high.
#[cfg(feature = "ghostty")]
fn vt_of(term: &libghostty_vt::Terminal<'_, '_>) -> Option<Vec<u8>> {
    use libghostty_vt::fmt::{Extras, Format, Formatter};
    let mut formatter = Formatter::new(term).ok()?;
    formatter.set_format(Format::Vt).ok()?.set_unwrap(true).ok()?.set_trim(false).ok()?.set_extras(Extras::ALL - Extras::PALETTE - Extras::TABSTOPS).ok()?;
    Some(formatter.format_alloc(None).ok()?.to_vec())
}

/// The primary screen behind a full-screen program, from a copy of the terminal that leaves the alternate screen.
#[cfg(feature = "ghostty")]
fn primary_behind(term: &libghostty_vt::Terminal<'_, '_>) -> Option<Vec<u8>> {
    let snapshot = term.encode_snapshot_alloc(None).ok()??;
    let mut copy = libghostty_vt::snapshot::Decoder::new_buf(&snapshot).ok()?.decode().ok()?;
    copy.vt_write(b"\x1b[?1049l");
    vt_of(&copy)
}

#[cfg(feature = "ghostty")]
fn notice_line(title: &[u8], body: &[u8]) -> Option<String> {
    let [title, body] = [title, body].map(|b| crate::program_status::display_line(&String::from_utf8_lossy(b)));
    match (title, body) {
        (Some(t), Some(b)) => Some(format!("{t}: {b}")),
        (t, b) => t.or(b),
    }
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
        Self::wire(libghostty_vt::Terminal::new(cols, rows).ok()?, scrollback)
    }

    fn wire(mut term: libghostty_vt::Terminal<'static, 'static>, scrollback: usize) -> Option<Self> {
        term.set_scrollback_max_lines(Some(scrollback)).ok()?;
        // libghostty also caps history at about one 400 KB page by default (some 600 lines), whatever the line limit.
        term.set_scrollback_max_bytes(Some(usize::MAX)).ok()?;
        term.set_continuation_max_bytes(CONTINUATION_BYTES).ok()?;
        let signals = std::sync::Arc::new(std::sync::Mutex::new(Signals::default()));
        let (replies, reports, notices) = (signals.clone(), signals.clone(), signals.clone());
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
        .ok()?
        .on_desktop_notification(move |_, n| {
            if let Some(line) = notice_line(n.title(), n.body()) {
                notices.lock().unwrap_or_else(|p| p.into_inner()).notices.push(line);
            }
        })
        .ok()?;
        Some(GhosttyScreen { term, signals, scrollback })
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

    fn paint(&mut self) -> Option<Vec<u8>> {
        let full_screen = self.term.active_screen().ok()? == libghostty_vt::screen::Screen::Alternate;
        let behind = if full_screen { [primary_behind(&self.term)?, b"\x1b[?1049h".to_vec()].concat() } else { Vec::new() };
        let unfinished = self.term.continuation_alloc(None).ok().flatten().map(|b| b.to_vec()).unwrap_or_default();
        // Each screen starts at the top left: the formatter writes from wherever the cursor is.
        Some([HOME.to_vec(), behind, HOME.to_vec(), vt_of(&self.term)?, unfinished].concat())
    }

    fn save(&self) -> Option<Vec<u8>> {
        Some(self.term.encode_snapshot_alloc(None).ok()??.to_vec())
    }

    fn load(&mut self, saved: &[u8]) -> bool {
        let Some(term) = libghostty_vt::snapshot::Decoder::new_buf(saved).ok().and_then(|d| d.decode().ok()) else { return false };
        match Self::wire(term, self.scrollback) {
            Some(screen) => {
                *self = screen;
                true
            }
            None => false,
        }
    }
}

pub fn screen_for(engine: VtEngine, cols: u16, rows: u16, scrollback: usize) -> Option<Box<dyn Screen>> {
    match engine {
        #[cfg(feature = "rio")]
        VtEngine::Rio => Some(Box::new(RioScreen::new(cols, rows, scrollback))),
        #[cfg(not(feature = "rio"))]
        VtEngine::Rio => None,
        #[cfg(feature = "ghostty")]
        VtEngine::Ghostty => GhosttyScreen::new(cols, rows, scrollback).map(|s| Box::new(s) as Box<dyn Screen>),
        #[cfg(not(feature = "ghostty"))]
        VtEngine::Ghostty => None,
        VtEngine::Xterm => None,
    }
}

#[cfg(test)]
mod tests {
    #[cfg(feature = "ghostty")]
    #[test]
    fn desktop_notifications_arrive_as_one_clean_line_each() {
        let mut screen = GhosttyScreen::new(40, 4, 10).unwrap();
        screen.write(b"\x1b]9;build done\x07\x1b]777;notify;Tests;3 failed\x1b\\\x1b]777;notify;;\x07");
        assert_eq!(screen.take_signals().notices, ["build done", "Tests: 3 failed"], "an empty one is dropped");
    }

    #[cfg(feature = "ghostty")]
    #[test]
    fn a_saved_ghostty_screen_loads_back_the_same_at_any_later_size() {
        let mut screen = GhosttyScreen::new(20, 4, 100).unwrap();
        screen.write(b"one\r\n\x1b[1mbold\x1b[0m two\r\nwrapped-line-that-is-longer-than-twenty");
        let saved = screen.save().unwrap();
        let mut other = GhosttyScreen::new(80, 24, 100).unwrap();
        assert!(other.load(&saved));
        assert_eq!(other.rows(), screen.rows(), "the same cells, wraps included");
        assert!(!other.load(b"not a snapshot"));
        assert_eq!(other.rows(), screen.rows(), "a bad snapshot changes nothing");
    }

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
        let expected = if cfg!(feature = "ghostty") { VtEngine::Ghostty } else if cfg!(feature = "rio") { VtEngine::Rio } else { VtEngine::Xterm };
        assert_eq!(VtEngine::default(), expected);
    }

    #[cfg(feature = "rio")]
    #[test]
    fn rio_puts_text_where_a_terminal_would() {
        let mut s = RioScreen::new(20, 4, 100);
        s.write(b"hello");
        assert_eq!(s.visible()[0], "hello");
        s.write(b"\r\nsecond");
        assert_eq!(s.visible()[1], "second");
    }

    #[cfg(feature = "rio")]
    #[test]
    fn rio_keeps_colour_out_of_the_text() {
        let mut s = RioScreen::new(20, 4, 100);
        s.write(b"\x1b[31mred\x1b[0m");
        assert_eq!(s.visible()[0], "red");
    }

    #[cfg(feature = "rio")]
    #[test]
    fn rio_follows_the_cursor_where_it_is_sent() {
        let mut s = RioScreen::new(20, 4, 100);
        s.write(b"\x1b[3;5Hthere");
        assert_eq!(s.visible()[2], "    there");
    }

    #[cfg(feature = "rio")]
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

    #[cfg(feature = "ghostty")]
    fn repainted(s: &mut GhosttyScreen) -> GhosttyScreen {
        let (cols, rows) = (s.term.cols().unwrap(), s.term.rows().unwrap());
        let mut fresh = GhosttyScreen::new(cols, rows, 100).unwrap();
        fresh.write(&s.paint().unwrap());
        fresh
    }

    #[cfg(feature = "ghostty")]
    fn text(s: &GhosttyScreen) -> String {
        use libghostty_vt::fmt::{Format, Formatter};
        let mut f = Formatter::new(&s.term).unwrap();
        f.set_format(Format::Plain).unwrap();
        String::from_utf8_lossy(&f.format_alloc(None).unwrap()).into_owned()
    }

    #[cfg(feature = "ghostty")]
    #[test]
    fn a_paint_draws_the_screen_and_its_history_again_with_the_cursor_and_modes() {
        let mut s = GhosttyScreen::new(20, 4, 100).unwrap();
        (0..10).for_each(|i| s.write(format!("line{i}\r\n").as_bytes()));
        s.write(b"\x1b[31mred\x1b[0m $ \x1b[?2004h");
        let mut again = repainted(&mut s);
        assert_eq!(text(&again), text(&s));
        assert!(text(&again).starts_with("line0\n"), "the history comes along");
        again.write(b"x");
        s.write(b"x");
        assert_eq!(again.rows(), s.rows(), "the cursor is where it was");
        assert!(again.term.mode(libghostty_vt::terminal::Mode::BRACKETED_PASTE).unwrap());
    }

    #[cfg(feature = "ghostty")]
    #[test]
    fn a_paint_keeps_a_wrapped_line_as_one_line() {
        let mut s = GhosttyScreen::new(10, 4, 100).unwrap();
        s.write(b"abcdefghijklmnop\r\nnext");
        let paint = s.paint().unwrap();
        assert!(paint.windows(16).any(|w| w == b"abcdefghijklmnop"), "{:?}", String::from_utf8_lossy(&paint));
        let again = repainted(&mut s);
        assert_eq!(again.rows(), s.rows());
    }

    #[cfg(feature = "ghostty")]
    #[test]
    fn a_paint_keeps_the_blank_rows_under_the_last_text() {
        let mut s = GhosttyScreen::new(20, 6, 100).unwrap();
        (0..10).for_each(|i| s.write(format!("line{i}\r\n").as_bytes()));
        s.write(b"\x1b[4A\x1b[J> \r\n--\x1b[1A\x1b[3G");
        let mut again = repainted(&mut s);
        s.write(b"\x1b[1Bx\x1b[2Ay");
        again.write(b"\x1b[1Bx\x1b[2Ay");
        assert_eq!(text(&again), text(&s), "relative moves after a paint land where they would have");
    }

    #[cfg(feature = "ghostty")]
    #[test]
    fn the_history_keeps_as_many_lines_as_the_config_asks_for() {
        let mut s = GhosttyScreen::new(120, 30, 10_000).unwrap();
        (0..5000).for_each(|i| s.write(format!("\x1b[3{}mline {i} with enough text to fill a usual terminal row\x1b[0m\r\n", i % 7).as_bytes()));
        let mut fresh = GhosttyScreen::new(120, 30, 10_000).unwrap();
        fresh.write(&s.paint().unwrap());
        assert!(text(&fresh).starts_with("line 0 "), "the oldest line comes along");
        let mut small = GhosttyScreen::new(120, 30, 100).unwrap();
        (0..500).for_each(|i| small.write(format!("line {i}\r\n").as_bytes()));
        assert!(!text(&small).contains("line 0\n"), "the line limit still trims");
    }

    #[cfg(feature = "ghostty")]
    #[test]
    fn a_paint_of_a_full_screen_program_keeps_the_shell_behind_it() {
        let mut s = GhosttyScreen::new(20, 4, 100).unwrap();
        s.write(b"$ vim\r\n");
        s.write(b"\x1b[?1049h\x1b[H~ vim");
        let mut again = repainted(&mut s);
        assert_eq!(again.rows()[0], "~ vim");
        again.write(b"\x1b[?1049l");
        assert_eq!(again.rows()[0], "$ vim", "the program leaves to the shell it started from");
    }

    #[cfg(feature = "ghostty")]
    #[test]
    fn a_paint_in_the_middle_of_an_escape_sequence_lets_the_rest_finish_it() {
        let mut s = GhosttyScreen::new(20, 4, 100).unwrap();
        s.write(b"ok \x1b[3");
        let mut again = repainted(&mut s);
        again.write(b"1mred");
        assert_eq!(again.rows()[0], "ok red");
    }

    #[test]
    fn the_client_engine_keeps_no_screen_in_the_daemon() {
        assert!(screen_for(VtEngine::Xterm, 80, 24, 100).is_none());
        assert_eq!(screen_for(VtEngine::Rio, 80, 24, 100).is_some(), cfg!(feature = "rio"));
        assert!(VtEngine::Xterm.available());
        assert_eq!(VtEngine::Ghostty.available(), cfg!(feature = "ghostty"));
        assert_eq!(VtEngine::Rio.available(), cfg!(feature = "rio"));
    }
}

