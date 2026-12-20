//! Table-driven VT100/VT220/xterm terminal state machine and grid mutator.

use crate::cell::{
    Cell, DEFAULT_COLOR, FLAG_BLINK, FLAG_BOLD, FLAG_DIM, FLAG_INVISIBLE, FLAG_ITALIC,
    FLAG_REVERSE, FLAG_STRIKETHROUGH, FLAG_UNDERLINE, WIDTH_CONTINUATION, WIDTH_DOUBLE,
    WIDTH_SINGLE,
};
use crate::grid::{clamp_dim, Grid, MAX_COLS, MAX_ROWS};
use crate::parser::{Action, Parser};
use crate::scrollback::Scrollback;

// Sorted, non-overlapping East Asian Wide & Emoji codepoint ranges (ported from terminal.zig).
const WIDE_RANGES: &[(u32, u32)] = &[
    (0x1100, 0x115F),
    (0x231A, 0x231B),
    (0x2329, 0x232A),
    (0x23E9, 0x23EC),
    (0x23F0, 0x23F0),
    (0x23F3, 0x23F3),
    (0x25FD, 0x25FE),
    (0x2614, 0x2615),
    (0x2648, 0x2653),
    (0x267F, 0x267F),
    (0x2693, 0x2693),
    (0x26A1, 0x26A1),
    (0x26AA, 0x26AB),
    (0x26BD, 0x26BE),
    (0x26C4, 0x26C5),
    (0x26CE, 0x26CE),
    (0x26D4, 0x26D4),
    (0x26EA, 0x26EA),
    (0x26F2, 0x26F3),
    (0x26F5, 0x26F5),
    (0x26FA, 0x26FA),
    (0x26FD, 0x26FD),
    (0x2705, 0x2705),
    (0x270A, 0x270B),
    (0x2728, 0x2728),
    (0x274C, 0x274C),
    (0x274E, 0x274E),
    (0x2753, 0x2755),
    (0x2757, 0x2757),
    (0x2795, 0x2797),
    (0x27B0, 0x27B0),
    (0x27BF, 0x27BF),
    (0x2B1B, 0x2B1C),
    (0x2B50, 0x2B50),
    (0x2B55, 0x2B55),
    (0x2E80, 0x2E99),
    (0x2E9B, 0x2EF3),
    (0x2F00, 0x2FD5),
    (0x2FF0, 0x2FFB),
    (0x3000, 0x303E),
    (0x3041, 0x33FF),
    (0x3400, 0x4DBF),
    (0x4E00, 0xA4C6),
    (0xA960, 0xA97C),
    (0xAC00, 0xD7A3),
    (0xF900, 0xFAFF),
    (0xFE10, 0xFE19),
    (0xFE30, 0xFE6B),
    (0xFF01, 0xFF60),
    (0xFFE0, 0xFFE6),
    (0x1F004, 0x1F004),
    (0x1F0CF, 0x1F0CF),
    (0x1F18E, 0x1F18E),
    (0x1F191, 0x1F19A),
    (0x1F200, 0x1F202),
    (0x1F210, 0x1F23B),
    (0x1F240, 0x1F248),
    (0x1F250, 0x1F251),
    (0x1F260, 0x1F265),
    (0x1F300, 0x1F64F),
    (0x1F680, 0x1F6FF),
    (0x1F900, 0x1F9FF),
    (0x1FA70, 0x1FAFF),
    (0x20000, 0x2FFFD),
    (0x30000, 0x3FFFD),
];

pub fn is_wide_codepoint(codepoint: u32) -> bool {
    WIDE_RANGES
        .binary_search_by(|&(start, end)| {
            if codepoint < start {
                core::cmp::Ordering::Greater
            } else if codepoint > end {
                core::cmp::Ordering::Less
            } else {
                core::cmp::Ordering::Equal
            }
        })
        .is_ok()
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum C0Op {
    Bell,
    Backspace,
    HorizontalTab,
    Linefeed,
    CarriageReturn,
}

// @table:protocols object=Terminal module=terminal
const C0_CONTROL_TABLE: &[(u8, C0Op)] = &[
    (0x07, C0Op::Bell),
    (0x08, C0Op::Backspace),
    (0x09, C0Op::HorizontalTab),
    (0x0A, C0Op::Linefeed),
    (0x0B, C0Op::Linefeed),
    (0x0C, C0Op::Linefeed),
    (0x0D, C0Op::CarriageReturn),
    (0x7F, C0Op::Backspace),
];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum EscDispatchOp {
    SaveCursor,
    RestoreCursor,
    Index,
    NextLine,
    ReverseIndex,
    FullReset,
    SetTabStop,
}

// @table:protocols object=Terminal module=terminal
const ESC_DISPATCH_TABLE: &[(u8, EscDispatchOp)] = &[
    (b'7', EscDispatchOp::SaveCursor),
    (b'8', EscDispatchOp::RestoreCursor),
    (b'D', EscDispatchOp::Index),
    (b'E', EscDispatchOp::NextLine),
    (b'M', EscDispatchOp::ReverseIndex),
    (b'c', EscDispatchOp::FullReset),
    (b'H', EscDispatchOp::SetTabStop),
];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum CsiDispatchOp {
    CursorUp,
    CursorDown,
    CursorForward,
    CursorBackward,
    CursorNextLine,
    CursorPrevLine,
    CursorToColumn,
    CursorPosition,
    EraseInDisplay,
    EraseInLine,
    InsertLines,
    DeleteLines,
    DeleteChars,
    ScrollUp,
    ScrollDown,
    EraseChars,
    CursorToRow,
    ClearTabStop,
    Sgr,
    DeviceStatus,
    SetScrollRegion,
    SaveCursor,
    RestoreCursor,
    InsertBlanks,
    Ignore,
}

// @table:protocols object=Terminal module=terminal
const CSI_DISPATCH_TABLE: &[(u8, CsiDispatchOp)] = &[
    (b'A', CsiDispatchOp::CursorUp),
    (b'B', CsiDispatchOp::CursorDown),
    (b'C', CsiDispatchOp::CursorForward),
    (b'D', CsiDispatchOp::CursorBackward),
    (b'E', CsiDispatchOp::CursorNextLine),
    (b'F', CsiDispatchOp::CursorPrevLine),
    (b'G', CsiDispatchOp::CursorToColumn),
    (b'H', CsiDispatchOp::CursorPosition),
    (b'f', CsiDispatchOp::CursorPosition),
    (b'J', CsiDispatchOp::EraseInDisplay),
    (b'K', CsiDispatchOp::EraseInLine),
    (b'L', CsiDispatchOp::InsertLines),
    (b'M', CsiDispatchOp::DeleteLines),
    (b'P', CsiDispatchOp::DeleteChars),
    (b'S', CsiDispatchOp::ScrollUp),
    (b'T', CsiDispatchOp::ScrollDown),
    (b'X', CsiDispatchOp::EraseChars),
    (b'a', CsiDispatchOp::CursorForward),
    (b'd', CsiDispatchOp::CursorToRow),
    (b'e', CsiDispatchOp::CursorDown),
    (b'g', CsiDispatchOp::ClearTabStop),
    (b'm', CsiDispatchOp::Sgr),
    (b'n', CsiDispatchOp::DeviceStatus),
    (b'r', CsiDispatchOp::SetScrollRegion),
    (b's', CsiDispatchOp::SaveCursor),
    (b't', CsiDispatchOp::Ignore),
    (b'u', CsiDispatchOp::RestoreCursor),
    (b'@', CsiDispatchOp::InsertBlanks),
    (b'`', CsiDispatchOp::CursorToColumn),
];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum DecModeOp {
    CursorKeysApp,
    OriginMode,
    AutoWrap,
    CursorBlink,
    LinefeedMode,
    CursorVisible,
    AltScreenNoSave,
    AltSaveRestoreCursor,
    AltScreenSaveCursor,
    BracketedPaste,
}

// @table:decisions object=Terminal module=terminal
const DEC_MODE_TABLE: &[(u16, DecModeOp)] = &[
    (1, DecModeOp::CursorKeysApp),
    (6, DecModeOp::OriginMode),
    (7, DecModeOp::AutoWrap),
    (12, DecModeOp::CursorBlink),
    (20, DecModeOp::LinefeedMode),
    (25, DecModeOp::CursorVisible),
    (47, DecModeOp::AltScreenNoSave),
    (1047, DecModeOp::AltScreenNoSave),
    (1048, DecModeOp::AltSaveRestoreCursor),
    (1049, DecModeOp::AltScreenSaveCursor),
    (2004, DecModeOp::BracketedPaste),
];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct SgrFlagRule {
    code: u16,
    set_mask: u8,
    clear_mask: u8,
}

// @table:decisions object=Terminal module=terminal
const SGR_FLAG_RULES: &[SgrFlagRule] = &[
    SgrFlagRule {
        code: 1,
        set_mask: FLAG_BOLD,
        clear_mask: 0,
    },
    SgrFlagRule {
        code: 2,
        set_mask: FLAG_DIM,
        clear_mask: 0,
    },
    SgrFlagRule {
        code: 3,
        set_mask: FLAG_ITALIC,
        clear_mask: 0,
    },
    SgrFlagRule {
        code: 4,
        set_mask: FLAG_UNDERLINE,
        clear_mask: 0,
    },
    SgrFlagRule {
        code: 5,
        set_mask: FLAG_BLINK,
        clear_mask: 0,
    },
    SgrFlagRule {
        code: 7,
        set_mask: FLAG_REVERSE,
        clear_mask: 0,
    },
    SgrFlagRule {
        code: 8,
        set_mask: FLAG_INVISIBLE,
        clear_mask: 0,
    },
    SgrFlagRule {
        code: 9,
        set_mask: FLAG_STRIKETHROUGH,
        clear_mask: 0,
    },
    SgrFlagRule {
        code: 22,
        set_mask: 0,
        clear_mask: FLAG_BOLD | FLAG_DIM,
    },
    SgrFlagRule {
        code: 23,
        set_mask: 0,
        clear_mask: FLAG_ITALIC,
    },
    SgrFlagRule {
        code: 24,
        set_mask: 0,
        clear_mask: FLAG_UNDERLINE,
    },
    SgrFlagRule {
        code: 25,
        set_mask: 0,
        clear_mask: FLAG_BLINK,
    },
    SgrFlagRule {
        code: 27,
        set_mask: 0,
        clear_mask: FLAG_REVERSE,
    },
    SgrFlagRule {
        code: 28,
        set_mask: 0,
        clear_mask: FLAG_INVISIBLE,
    },
    SgrFlagRule {
        code: 29,
        set_mask: 0,
        clear_mask: FLAG_STRIKETHROUGH,
    },
];

pub const TITLE_BUF_LEN: usize = 256;
pub const RESPONSE_BUF_LEN: usize = 64;

const fn default_tab_stops() -> [u8; MAX_COLS] {
    let mut stops = [0u8; MAX_COLS];
    let mut i = 8;
    while i < MAX_COLS {
        stops[i] = 1;
        i += 8;
    }
    stops
}

pub struct Terminal {
    pub grid: Grid,
    pub parser: Parser,

    pub cols: u16,
    pub rows: u16,

    pub cursor_row: u16,
    pub cursor_col: u16,
    pub cursor_visible: bool,
    pub wrap_pending: bool,

    pub saved_cursor_row: u16,
    pub saved_cursor_col: u16,
    pub saved_fg: u16,
    pub saved_bg: u16,
    pub saved_flags: u8,

    pub current_fg: u16,
    pub current_bg: u16,
    pub current_flags: u8,

    pub scroll_top: u16,
    pub scroll_bottom: u16,

    pub auto_wrap: bool,
    pub origin_mode: bool,
    pub cursor_keys_app: bool,
    pub bracketed_paste: bool,
    pub linefeed_mode: bool,

    pub alt_saved_cursor_row: u16,
    pub alt_saved_cursor_col: u16,
    pub alt_saved_fg: u16,
    pub alt_saved_bg: u16,
    pub alt_saved_flags: u8,
    pub using_alt_screen: bool,

    pub title_buf: [u8; TITLE_BUF_LEN],
    pub title_len: u16,
    pub title_changed: bool,

    pub response_buf: [u8; RESPONSE_BUF_LEN],
    pub response_len: u8,

    pub tab_stops: [u8; MAX_COLS],
}

impl Terminal {
    /// Const zero-initialized constructor for `static` BSS storage (keeps `.wasm` compact).
    /// Call `reset(cols, rows)` before use.
    pub const fn new_const() -> Self {
        Self {
            grid: Grid::new_const(),
            parser: Parser::new(),
            cols: 0,
            rows: 0,
            cursor_row: 0,
            cursor_col: 0,
            cursor_visible: false,
            wrap_pending: false,
            saved_cursor_row: 0,
            saved_cursor_col: 0,
            saved_fg: 0,
            saved_bg: 0,
            saved_flags: 0,
            current_fg: 0,
            current_bg: 0,
            current_flags: 0,
            scroll_top: 0,
            scroll_bottom: 0,
            auto_wrap: false,
            origin_mode: false,
            cursor_keys_app: false,
            bracketed_paste: false,
            linefeed_mode: false,
            alt_saved_cursor_row: 0,
            alt_saved_cursor_col: 0,
            alt_saved_fg: 0,
            alt_saved_bg: 0,
            alt_saved_flags: 0,
            using_alt_screen: false,
            title_buf: [0; TITLE_BUF_LEN],
            title_len: 0,
            title_changed: false,
            response_buf: [0; RESPONSE_BUF_LEN],
            response_len: 0,
            tab_stops: [0; MAX_COLS],
        }
    }

    /// Allocate a `Terminal` directly on the heap without creating a ~770 KB stack temporary.
    #[cfg(feature = "std")]
    pub fn new_boxed(cols: u16, rows: u16) -> std::boxed::Box<Self> {
        let layout = std::alloc::Layout::new::<Self>();
        // SAFETY: `Terminal` contains only plain integers, bools (0 is false), enums (0 valid via reset),
        // and arrays. `reset` initializes every field immediately before returning.
        let ptr = unsafe { std::alloc::alloc_zeroed(layout) as *mut Self };
        if ptr.is_null() {
            std::alloc::handle_alloc_error(layout);
        }
        let mut term = unsafe { std::boxed::Box::from_raw(ptr) };
        term.reset(cols, rows);
        term
    }

    /// Reset terminal state and grid dimensions in-place.
    pub fn reset(&mut self, cols: u16, rows: u16) {
        let c = clamp_dim(cols, MAX_COLS);
        let r = clamp_dim(rows, MAX_ROWS);
        self.grid.reset(c, r);
        self.parser.reset();
        self.cols = c;
        self.rows = r;
        self.cursor_row = 0;
        self.cursor_col = 0;
        self.cursor_visible = true;
        self.wrap_pending = false;
        self.saved_cursor_row = 0;
        self.saved_cursor_col = 0;
        self.saved_fg = DEFAULT_COLOR;
        self.saved_bg = DEFAULT_COLOR;
        self.saved_flags = 0;
        self.current_fg = DEFAULT_COLOR;
        self.current_bg = DEFAULT_COLOR;
        self.current_flags = 0;
        self.scroll_top = 0;
        self.scroll_bottom = r;
        self.auto_wrap = true;
        self.origin_mode = false;
        self.cursor_keys_app = false;
        self.bracketed_paste = false;
        self.linefeed_mode = false;
        self.alt_saved_cursor_row = 0;
        self.alt_saved_cursor_col = 0;
        self.alt_saved_fg = DEFAULT_COLOR;
        self.alt_saved_bg = DEFAULT_COLOR;
        self.alt_saved_flags = 0;
        self.using_alt_screen = false;
        self.title_len = 0;
        self.title_changed = false;
        self.response_len = 0;
        self.tab_stops = default_tab_stops();
    }

    pub fn write(&mut self, data: &[u8]) {
        self.write_with(data, None, None);
    }

    pub fn write_with(
        &mut self,
        data: &[u8],
        mut scrollback: Option<&mut Scrollback>,
        mut alt_grid: Option<&mut Grid>,
    ) {
        for &byte in data {
            self.process_byte(byte, scrollback.as_deref_mut(), alt_grid.as_deref_mut());
        }
    }

    pub fn resize(&mut self, new_cols: u16, new_rows: u16) {
        self.resize_with(new_cols, new_rows, None);
    }

    pub fn resize_with(
        &mut self,
        new_cols: u16,
        new_rows: u16,
        scrollback: Option<&mut Scrollback>,
    ) {
        let cols = clamp_dim(new_cols, MAX_COLS);
        let rows = clamp_dim(new_rows, MAX_ROWS);
        let old_cols = self.cols;
        let old_rows = self.rows;

        if cols == old_cols && rows == old_rows {
            return;
        }

        // Clear cells beyond the new column width for each preserved row.
        if cols < old_cols {
            let preserve_rows = rows.min(old_rows) as usize;
            let mut r = 0;
            while r < preserve_rows {
                let mut c = cols as usize;
                while c < old_cols as usize {
                    self.grid.cells[r][c] = Cell::BLANK;
                    c += 1;
                }
                r += 1;
            }
        }

        // Push excess bottom rows into scrollback when shrinking vertically.
        if rows < old_rows && !self.using_alt_screen {
            if let Some(sb) = scrollback {
                let width = cols.min(old_cols);
                let mut r = rows as usize;
                while r < old_rows as usize {
                    sb.push(&self.grid.cells[r], width);
                    r += 1;
                }
            }
        }

        self.cols = cols;
        self.rows = rows;
        self.grid.cols = cols;
        self.grid.rows = rows;

        // Clear any newly exposed rows when growing vertically.
        if rows > old_rows {
            let mut r = old_rows;
            while r < rows {
                self.grid.clear_row(r);
                r += 1;
            }
        }

        // Clear newly exposed columns when growing horizontally.
        if cols > old_cols {
            let preserve_rows = old_rows.min(rows) as usize;
            let mut r = 0;
            while r < preserve_rows {
                let mut c = old_cols as usize;
                while c < cols as usize {
                    self.grid.cells[r][c] = Cell::BLANK;
                    c += 1;
                }
                self.grid.dirty[r] = 1;
                r += 1;
            }
        }

        self.scroll_top = 0;
        self.scroll_bottom = rows;

        if self.cursor_col >= cols {
            self.cursor_col = cols - 1;
        }
        if self.cursor_row >= rows {
            self.cursor_row = rows - 1;
        }

        self.grid.mark_all_dirty();
    }

    pub fn title(&self) -> &[u8] {
        &self.title_buf[..self.title_len as usize]
    }

    pub fn take_title_changed(&mut self) -> bool {
        if self.title_changed {
            self.title_changed = false;
            true
        } else {
            false
        }
    }

    pub fn response(&self) -> &[u8] {
        &self.response_buf[..self.response_len as usize]
    }

    pub fn clear_response(&mut self) {
        self.response_len = 0;
    }

    // -- Byte processing --

    fn process_byte(
        &mut self,
        byte: u8,
        scrollback: Option<&mut Scrollback>,
        alt_grid: Option<&mut Grid>,
    ) {
        match self.parser.feed(byte) {
            Action::None => {}
            Action::Print => self.print_char(self.parser.print_char, scrollback),
            Action::Execute => self.execute_control(self.parser.execute_byte, scrollback),
            Action::CsiDispatch => self.handle_csi(scrollback, alt_grid),
            Action::EscDispatch => self.handle_esc(scrollback),
            Action::OscDispatch => self.handle_osc(),
        }
    }

    // -- Print --

    fn clear_wide_artifacts_around_cursor(&mut self) {
        let current = self.grid.get_cell(self.cursor_row, self.cursor_col);

        if current.width == WIDTH_DOUBLE && self.cursor_col + 1 < self.cols {
            self.grid
                .set_cell(self.cursor_row, self.cursor_col + 1, Cell::BLANK);
        }

        if current.width == WIDTH_CONTINUATION && self.cursor_col > 0 {
            let prev_col = self.cursor_col - 1;
            let prev = self.grid.get_cell(self.cursor_row, prev_col);
            if prev.width == WIDTH_DOUBLE {
                self.grid.set_cell(self.cursor_row, prev_col, Cell::BLANK);
            }
        }

        if self.cursor_col > 0 {
            let prev_col = self.cursor_col - 1;
            let prev = self.grid.get_cell(self.cursor_row, prev_col);
            if prev.width == WIDTH_DOUBLE {
                self.grid
                    .set_cell(self.cursor_row, self.cursor_col, Cell::BLANK);
            }
        }
    }

    fn print_char(&mut self, codepoint: u32, mut scrollback: Option<&mut Scrollback>) {
        if self.wrap_pending {
            self.cursor_col = 0;
            self.do_linefeed(scrollback.as_deref_mut());
            self.wrap_pending = false;
        }

        let width: u8 = if is_wide_codepoint(codepoint) {
            WIDTH_DOUBLE
        } else {
            WIDTH_SINGLE
        };
        self.clear_wide_artifacts_around_cursor();

        if width == WIDTH_DOUBLE && self.cursor_col == self.cols - 1 {
            if self.auto_wrap {
                self.cursor_col = 0;
                self.do_linefeed(scrollback);
            } else {
                self.grid.set_cell(
                    self.cursor_row,
                    self.cursor_col,
                    Cell::new(
                        ' ' as u32,
                        self.current_fg,
                        self.current_bg,
                        self.current_flags,
                        WIDTH_SINGLE,
                    ),
                );
                return;
            }
        }

        self.grid.set_cell(
            self.cursor_row,
            self.cursor_col,
            Cell::new(
                codepoint,
                self.current_fg,
                self.current_bg,
                self.current_flags,
                width,
            ),
        );

        if width == WIDTH_DOUBLE && self.cursor_col + 1 < self.cols {
            self.grid.set_cell(
                self.cursor_row,
                self.cursor_col + 1,
                Cell::new(
                    ' ' as u32,
                    self.current_fg,
                    self.current_bg,
                    self.current_flags,
                    WIDTH_CONTINUATION,
                ),
            );
        }

        if self.cursor_col + (width as u16) < self.cols {
            self.cursor_col += width as u16;
        } else if self.auto_wrap {
            self.wrap_pending = true;
        }
    }

    // -- C0 control codes --

    fn execute_control(&mut self, byte: u8, scrollback: Option<&mut Scrollback>) {
        let Some(&(_, op)) = C0_CONTROL_TABLE.iter().find(|&&(b, _)| b == byte) else {
            return;
        };
        match op {
            C0Op::Bell => {}
            C0Op::Backspace => self.backspace(),
            C0Op::HorizontalTab => self.horizontal_tab(),
            C0Op::Linefeed => {
                self.do_linefeed(scrollback);
                if self.linefeed_mode {
                    self.carriage_return();
                }
            }
            C0Op::CarriageReturn => self.carriage_return(),
        }
    }

    fn backspace(&mut self) {
        if self.cursor_col > 0 {
            self.cursor_col -= 1;
            self.wrap_pending = false;
        }
    }

    fn horizontal_tab(&mut self) {
        let mut col = self.cursor_col + 1;
        while col < self.cols {
            if self.tab_stops[col as usize] == 1 {
                break;
            }
            col += 1;
        }
        self.cursor_col = if col >= self.cols { self.cols - 1 } else { col };
        self.wrap_pending = false;
    }

    fn do_linefeed(&mut self, scrollback: Option<&mut Scrollback>) {
        if self.cursor_row + 1 >= self.scroll_bottom {
            if !self.using_alt_screen && self.scroll_top == 0 {
                if let Some(sb) = scrollback {
                    sb.push(&self.grid.cells[self.scroll_top as usize], self.cols);
                }
            }
            self.grid.scroll_up(self.scroll_top, self.scroll_bottom, 1);
        } else {
            self.cursor_row += 1;
        }
    }

    fn carriage_return(&mut self) {
        self.cursor_col = 0;
        self.wrap_pending = false;
    }

    // -- ESC dispatch --

    fn handle_esc(&mut self, scrollback: Option<&mut Scrollback>) {
        let byte = self.parser.execute_byte;
        let has_inter = self.parser.intermediate_count > 0;
        let inter0 = if has_inter {
            self.parser.intermediates[0]
        } else {
            0
        };

        if has_inter && inter0 == b'#' && byte == b'8' {
            self.decaln();
            return;
        }

        let Some(&(_, op)) = ESC_DISPATCH_TABLE.iter().find(|&&(b, _)| b == byte) else {
            return;
        };
        match op {
            EscDispatchOp::SaveCursor => self.save_cursor(),
            EscDispatchOp::RestoreCursor => self.restore_cursor(),
            EscDispatchOp::Index => self.do_linefeed(scrollback),
            EscDispatchOp::NextLine => {
                self.carriage_return();
                self.do_linefeed(scrollback);
            }
            EscDispatchOp::ReverseIndex => self.reverse_index(),
            EscDispatchOp::FullReset => self.reset(self.cols, self.rows),
            EscDispatchOp::SetTabStop => self.set_tab_stop(),
        }
    }

    fn decaln(&mut self) {
        let cell = Cell::new('E' as u32, DEFAULT_COLOR, DEFAULT_COLOR, 0, WIDTH_SINGLE);
        let mut r = 0;
        while r < self.rows {
            let mut c = 0;
            while c < self.cols {
                self.grid.set_cell(r, c, cell);
                c += 1;
            }
            r += 1;
        }
        self.cursor_row = 0;
        self.cursor_col = 0;
    }

    fn set_tab_stop(&mut self) {
        if (self.cursor_col as usize) < MAX_COLS {
            self.tab_stops[self.cursor_col as usize] = 1;
        }
    }

    fn save_cursor(&mut self) {
        self.saved_cursor_row = self.cursor_row;
        self.saved_cursor_col = self.cursor_col;
        self.saved_fg = self.current_fg;
        self.saved_bg = self.current_bg;
        self.saved_flags = self.current_flags;
    }

    fn restore_cursor(&mut self) {
        self.cursor_row = self.saved_cursor_row.min(self.rows.saturating_sub(1));
        self.cursor_col = self.saved_cursor_col.min(self.cols.saturating_sub(1));
        self.current_fg = self.saved_fg;
        self.current_bg = self.saved_bg;
        self.current_flags = self.saved_flags;
        self.wrap_pending = false;
    }

    fn reverse_index(&mut self) {
        if self.cursor_row == self.scroll_top {
            self.grid
                .scroll_down(self.scroll_top, self.scroll_bottom, 1);
        } else if self.cursor_row > 0 {
            self.cursor_row -= 1;
        }
    }

    // -- CSI dispatch --

    fn handle_csi(&mut self, scrollback: Option<&mut Scrollback>, alt_grid: Option<&mut Grid>) {
        let final_byte = self.parser.execute_byte;

        if self.parser.csi_private == b'?' {
            self.handle_private_mode(final_byte, alt_grid);
            return;
        }
        if self.parser.csi_private == b'!' && final_byte == b'p' {
            self.soft_reset();
            return;
        }

        let Some(&(_, op)) = CSI_DISPATCH_TABLE.iter().find(|&&(b, _)| b == final_byte) else {
            return;
        };
        let p0_1 = self.parser.get_param(0, 1);
        let p0_0 = self.parser.get_param(0, 0);
        let p1_1 = self.parser.get_param(1, 1);

        match op {
            CsiDispatchOp::CursorUp => self.cursor_up(p0_1),
            CsiDispatchOp::CursorDown => self.cursor_down(p0_1),
            CsiDispatchOp::CursorForward => self.cursor_forward(p0_1),
            CsiDispatchOp::CursorBackward => self.cursor_backward(p0_1),
            CsiDispatchOp::CursorNextLine => {
                self.cursor_down(p0_1);
                self.cursor_col = 0;
            }
            CsiDispatchOp::CursorPrevLine => {
                self.cursor_up(p0_1);
                self.cursor_col = 0;
            }
            CsiDispatchOp::CursorToColumn => self.cursor_to_column(p0_1),
            CsiDispatchOp::CursorPosition => self.cursor_position(p0_1, p1_1),
            CsiDispatchOp::EraseInDisplay => self.erase_in_display(p0_0, scrollback),
            CsiDispatchOp::EraseInLine => self.erase_in_line(p0_0),
            CsiDispatchOp::InsertLines => self.insert_lines(p0_1),
            CsiDispatchOp::DeleteLines => self.delete_lines(p0_1),
            CsiDispatchOp::DeleteChars => self.delete_chars(p0_1),
            CsiDispatchOp::ScrollUp => self.scroll_up_n(p0_1, scrollback),
            CsiDispatchOp::ScrollDown => self.scroll_down_n(p0_1),
            CsiDispatchOp::EraseChars => self.erase_chars(p0_1),
            CsiDispatchOp::CursorToRow => self.cursor_to_row(p0_1),
            CsiDispatchOp::ClearTabStop => self.clear_tab_stop(p0_0),
            CsiDispatchOp::Sgr => self.handle_sgr(),
            CsiDispatchOp::DeviceStatus => self.handle_device_status(),
            CsiDispatchOp::SetScrollRegion => {
                self.set_scroll_region(p0_1, self.parser.get_param(1, self.rows));
            }
            CsiDispatchOp::SaveCursor => self.save_cursor(),
            CsiDispatchOp::RestoreCursor => self.restore_cursor(),
            CsiDispatchOp::InsertBlanks => self.insert_blanks(p0_1),
            CsiDispatchOp::Ignore => {}
        }
    }

    fn handle_private_mode(&mut self, final_byte: u8, alt_grid: Option<&mut Grid>) {
        match final_byte {
            b'h' => self.set_private_mode(true, alt_grid),
            b'l' => self.set_private_mode(false, alt_grid),
            _ => {}
        }
    }

    fn set_private_mode(&mut self, enabled: bool, mut alt_grid: Option<&mut Grid>) {
        let count = if self.parser.param_count == 0 {
            1
        } else {
            self.parser.param_count as usize
        };
        let mut i = 0;
        while i < count {
            let mode = self.parser.params[i];
            if let Some(&(_, op)) = DEC_MODE_TABLE.iter().find(|&&(m, _)| m == mode) {
                match op {
                    DecModeOp::CursorKeysApp => self.cursor_keys_app = enabled,
                    DecModeOp::OriginMode => self.origin_mode = enabled,
                    DecModeOp::AutoWrap => self.auto_wrap = enabled,
                    DecModeOp::CursorBlink => {}
                    DecModeOp::LinefeedMode => self.linefeed_mode = enabled,
                    DecModeOp::CursorVisible => self.cursor_visible = enabled,
                    DecModeOp::AltScreenNoSave => {
                        self.switch_screen(enabled, false, alt_grid.as_deref_mut());
                    }
                    DecModeOp::AltSaveRestoreCursor => {
                        if enabled {
                            self.save_cursor();
                        } else {
                            self.restore_cursor();
                        }
                    }
                    DecModeOp::AltScreenSaveCursor => {
                        self.switch_screen(enabled, true, alt_grid.as_deref_mut());
                    }
                    DecModeOp::BracketedPaste => self.bracketed_paste = enabled,
                }
            }
            i += 1;
        }
    }

    fn switch_screen(&mut self, alt: bool, save_cursor: bool, alt_grid: Option<&mut Grid>) {
        if alt == self.using_alt_screen {
            return;
        }
        let Some(ag) = alt_grid else {
            return;
        };

        if alt {
            if save_cursor {
                self.save_cursor_to_alt();
            }
            ag.copy_from(&self.grid);
            self.grid.reset(self.cols, self.rows);
            self.using_alt_screen = true;
        } else {
            self.grid.copy_from(ag);
            self.grid.cols = self.cols;
            self.grid.rows = self.rows;
            self.using_alt_screen = false;
            if save_cursor {
                self.restore_cursor_from_alt();
            }
            self.grid.mark_all_dirty();
        }
        self.scroll_top = 0;
        self.scroll_bottom = self.rows;
    }

    fn save_cursor_to_alt(&mut self) {
        self.alt_saved_cursor_row = self.cursor_row;
        self.alt_saved_cursor_col = self.cursor_col;
        self.alt_saved_fg = self.current_fg;
        self.alt_saved_bg = self.current_bg;
        self.alt_saved_flags = self.current_flags;
    }

    fn restore_cursor_from_alt(&mut self) {
        self.cursor_row = self.alt_saved_cursor_row.min(self.rows.saturating_sub(1));
        self.cursor_col = self.alt_saved_cursor_col.min(self.cols.saturating_sub(1));
        self.current_fg = self.alt_saved_fg;
        self.current_bg = self.alt_saved_bg;
        self.current_flags = self.alt_saved_flags;
        self.wrap_pending = false;
    }

    fn soft_reset(&mut self) {
        self.cursor_visible = true;
        self.origin_mode = false;
        self.auto_wrap = true;
        self.cursor_keys_app = false;
        self.bracketed_paste = false;
        self.scroll_top = 0;
        self.scroll_bottom = self.rows;
        self.reset_style();
    }

    fn handle_device_status(&mut self) {
        if self.parser.get_param(0, 0) == 6 {
            let row = self.cursor_row + 1;
            let col = self.cursor_col + 1;
            let mut buf = [0u8; RESPONSE_BUF_LEN];
            let mut len = 0usize;
            buf[len] = 0x1B;
            len += 1;
            buf[len] = b'[';
            len += 1;
            len = append_u16(&mut buf, len, row);
            buf[len] = b';';
            len += 1;
            len = append_u16(&mut buf, len, col);
            buf[len] = b'R';
            len += 1;
            self.response_buf = buf;
            self.response_len = len as u8;
        }
    }

    // -- Cursor movement --

    fn cursor_up(&mut self, n: u16) {
        let amount = if n == 0 { 1 } else { n };
        self.cursor_row = self.cursor_row.saturating_sub(amount);
        self.wrap_pending = false;
    }

    fn cursor_down(&mut self, n: u16) {
        let amount = if n == 0 { 1 } else { n };
        let max = self.rows.saturating_sub(1);
        self.cursor_row = self.cursor_row.saturating_add(amount).min(max);
        self.wrap_pending = false;
    }

    fn cursor_forward(&mut self, n: u16) {
        let amount = if n == 0 { 1 } else { n };
        let max = self.cols.saturating_sub(1);
        self.cursor_col = self.cursor_col.saturating_add(amount).min(max);
        self.wrap_pending = false;
    }

    fn cursor_backward(&mut self, n: u16) {
        let amount = if n == 0 { 1 } else { n };
        self.cursor_col = self.cursor_col.saturating_sub(amount);
        self.wrap_pending = false;
    }

    fn cursor_position(&mut self, row_param: u16, col_param: u16) {
        let r = row_param.saturating_sub(1);
        let c = col_param.saturating_sub(1);
        self.cursor_row = r.min(self.rows.saturating_sub(1));
        self.cursor_col = c.min(self.cols.saturating_sub(1));
        self.wrap_pending = false;
    }

    fn cursor_to_column(&mut self, col_param: u16) {
        let c = col_param.saturating_sub(1);
        self.cursor_col = c.min(self.cols.saturating_sub(1));
        self.wrap_pending = false;
    }

    fn cursor_to_row(&mut self, row_param: u16) {
        let r = row_param.saturating_sub(1);
        self.cursor_row = r.min(self.rows.saturating_sub(1));
        self.wrap_pending = false;
    }

    // -- Erase operations --

    fn erase_in_display(&mut self, mode: u16, scrollback: Option<&mut Scrollback>) {
        match mode {
            0 => {
                self.grid
                    .clear_range(self.cursor_row, self.cursor_col, self.cols);
                let mut r = self.cursor_row + 1;
                while r < self.rows {
                    self.grid.clear_row(r);
                    r += 1;
                }
            }
            1 => {
                let mut r = 0;
                while r < self.cursor_row {
                    self.grid.clear_row(r);
                    r += 1;
                }
                self.grid
                    .clear_range(self.cursor_row, 0, self.cursor_col + 1);
            }
            2 => self.grid.clear(),
            3 => {
                self.grid.clear();
                if let Some(sb) = scrollback {
                    sb.reset();
                }
            }
            _ => {}
        }
    }

    fn erase_in_line(&mut self, mode: u16) {
        match mode {
            0 => self
                .grid
                .clear_range(self.cursor_row, self.cursor_col, self.cols),
            1 => self
                .grid
                .clear_range(self.cursor_row, 0, self.cursor_col + 1),
            2 => self.grid.clear_row(self.cursor_row),
            _ => {}
        }
    }

    fn erase_chars(&mut self, n: u16) {
        let count = if n == 0 { 1 } else { n };
        let end = self.cursor_col.saturating_add(count).min(self.cols);
        self.grid.clear_range(self.cursor_row, self.cursor_col, end);
    }

    // -- Insert / delete --

    fn insert_lines(&mut self, n: u16) {
        if self.cursor_row < self.scroll_top || self.cursor_row >= self.scroll_bottom {
            return;
        }
        let count = if n == 0 { 1 } else { n };
        self.grid
            .scroll_down(self.cursor_row, self.scroll_bottom, count);
    }

    fn delete_lines(&mut self, n: u16) {
        if self.cursor_row < self.scroll_top || self.cursor_row >= self.scroll_bottom {
            return;
        }
        let count = if n == 0 { 1 } else { n };
        self.grid
            .scroll_up(self.cursor_row, self.scroll_bottom, count);
    }

    fn delete_chars(&mut self, n: u16) {
        let count = (if n == 0 { 1 } else { n }) as usize;
        let row = self.cursor_row as usize;
        let cols = self.cols as usize;
        let mut col = self.cursor_col as usize;
        while col + count < cols {
            self.grid.cells[row][col] = self.grid.cells[row][col + count];
            col += 1;
        }
        while col < cols {
            self.grid.cells[row][col] = Cell::BLANK;
            col += 1;
        }
        self.grid.dirty[row] = 1;
    }

    fn insert_blanks(&mut self, n: u16) {
        let count = (if n == 0 { 1 } else { n }) as usize;
        let row = self.cursor_row as usize;
        let cols = self.cols as usize;
        let start = self.cursor_col as usize;
        if start + count >= cols {
            self.grid
                .clear_range(self.cursor_row, self.cursor_col, self.cols);
            return;
        }
        let mut col = cols - 1;
        while col >= start + count {
            self.grid.cells[row][col] = self.grid.cells[row][col - count];
            if col == 0 {
                break;
            }
            col -= 1;
        }
        let end = (start + count).min(cols);
        let mut c = start;
        while c < end {
            self.grid.cells[row][c] = Cell::BLANK;
            c += 1;
        }
        self.grid.dirty[row] = 1;
    }

    fn scroll_up_n(&mut self, n: u16, scrollback: Option<&mut Scrollback>) {
        let count = if n == 0 { 1 } else { n };
        if !self.using_alt_screen && self.scroll_top == 0 {
            if let Some(sb) = scrollback {
                let limit = count.min(self.scroll_bottom.saturating_sub(self.scroll_top));
                let mut i = 0;
                while i < limit {
                    sb.push(&self.grid.cells[(self.scroll_top + i) as usize], self.cols);
                    i += 1;
                }
            }
        }
        self.grid
            .scroll_up(self.scroll_top, self.scroll_bottom, count);
    }

    fn scroll_down_n(&mut self, n: u16) {
        let count = if n == 0 { 1 } else { n };
        self.grid
            .scroll_down(self.scroll_top, self.scroll_bottom, count);
    }

    // -- Scroll region --

    fn set_scroll_region(&mut self, top_param: u16, bottom_param: u16) {
        let top = top_param.saturating_sub(1);
        let bottom = bottom_param.min(self.rows);
        if top < bottom {
            self.scroll_top = top;
            self.scroll_bottom = bottom;
            self.cursor_row = if self.origin_mode { top } else { 0 };
            self.cursor_col = 0;
            self.wrap_pending = false;
        }
    }

    // -- Tab stops --

    fn clear_tab_stop(&mut self, mode: u16) {
        match mode {
            0 => {
                if (self.cursor_col as usize) < MAX_COLS {
                    self.tab_stops[self.cursor_col as usize] = 0;
                }
            }
            3 => self.tab_stops = [0; MAX_COLS],
            _ => {}
        }
    }

    // -- SGR (Select Graphic Rendition) --

    fn handle_sgr(&mut self) {
        if self.parser.param_count == 0 {
            self.reset_style();
            return;
        }

        let count = self.parser.param_count as usize;
        let mut i = 0;
        while i < count {
            let p = self.parser.params[i];
            if let Some(rule) = SGR_FLAG_RULES.iter().find(|r| r.code == p) {
                self.current_flags = (self.current_flags & !rule.clear_mask) | rule.set_mask;
            } else {
                match p {
                    0 => self.reset_style(),
                    30..=37 => self.current_fg = p - 30,
                    38 => {
                        let (color, advance) = self.parse_extended_color(i);
                        if let Some(c) = color {
                            self.current_fg = c;
                        }
                        i += advance;
                    }
                    39 => self.current_fg = DEFAULT_COLOR,
                    40..=47 => self.current_bg = p - 40,
                    48 => {
                        let (color, advance) = self.parse_extended_color(i);
                        if let Some(c) = color {
                            self.current_bg = c;
                        }
                        i += advance;
                    }
                    49 => self.current_bg = DEFAULT_COLOR,
                    90..=97 => self.current_fg = p - 90 + 8,
                    100..=107 => self.current_bg = p - 100 + 8,
                    _ => {}
                }
            }
            i += 1;
        }
    }

    fn parse_extended_color(&self, start: usize) -> (Option<u16>, usize) {
        let count = self.parser.param_count as usize;
        if start + 1 >= count {
            return (None, 0);
        }
        let kind = self.parser.params[start + 1];
        if kind == 5 && start + 2 < count {
            return (Some(self.parser.params[start + 2]), 2);
        }
        if kind == 2 && start + 4 < count {
            let r = self.parser.params[start + 2] as u8;
            let g = self.parser.params[start + 3] as u8;
            let b = self.parser.params[start + 4] as u8;
            return (Some(rgb_to_256(r, g, b)), 4);
        }
        (None, 0)
    }

    fn reset_style(&mut self) {
        self.current_fg = DEFAULT_COLOR;
        self.current_bg = DEFAULT_COLOR;
        self.current_flags = 0;
    }

    // -- OSC --

    fn handle_osc(&mut self) {
        if self.parser.osc_len < 2 {
            return;
        }
        let data = &self.parser.osc_data[..self.parser.osc_len as usize];
        if (data[0] == b'0' || data[0] == b'2') && data[1] == b';' {
            let title = &data[2..];
            let len = title.len().min(TITLE_BUF_LEN);
            self.title_buf[..len].copy_from_slice(&title[..len]);
            self.title_len = len as u16;
            self.title_changed = true;
        }
    }
}

fn append_u16(buf: &mut [u8], start: usize, mut val: u16) -> usize {
    if val == 0 {
        buf[start] = b'0';
        return start + 1;
    }
    let mut tmp = [0u8; 5];
    let mut count = 0;
    while val > 0 {
        tmp[count] = (val % 10) as u8 + b'0';
        val /= 10;
        count += 1;
    }
    let mut pos = start;
    while count > 0 {
        count -= 1;
        buf[pos] = tmp[count];
        pos += 1;
    }
    pos
}

pub fn rgb_to_256(r: u8, g: u8, b: u8) -> u16 {
    if r == g && g == b {
        if r < 8 {
            return 16;
        }
        if r > 248 {
            return 231;
        }
        let idx = ((r as u32 - 8) / 10).min(23);
        return idx as u16 + 232;
    }
    let ri = ((r as u32 * 5 + 127) / 255) as u16;
    let gi = ((g as u32 * 5 + 127) / 255) as u16;
    let bi = ((b as u32 * 5 + 127) / 255) as u16;
    16 + ri * 36 + gi * 6 + bi
}

/// Safe heap-backed terminal instance owning main `Terminal`, alternate `Grid`, and `Scrollback`.
#[cfg(feature = "std")]
pub struct WTerm {
    terminal: std::boxed::Box<Terminal>,
    alt_grid: std::boxed::Box<Grid>,
    scrollback: std::boxed::Box<Scrollback>,
}

#[cfg(feature = "std")]
impl WTerm {
    pub fn new(cols: u16, rows: u16) -> Self {
        Self {
            terminal: Terminal::new_boxed(cols, rows),
            alt_grid: Grid::new_boxed(cols, rows),
            scrollback: Scrollback::new_boxed(),
        }
    }

    pub fn reset(&mut self, cols: u16, rows: u16) {
        self.terminal.reset(cols, rows);
        self.alt_grid.reset(cols, rows);
        self.scrollback.reset();
    }

    pub fn write(&mut self, data: &[u8]) {
        self.terminal
            .write_with(data, Some(&mut self.scrollback), Some(&mut self.alt_grid));
    }

    pub fn write_str(&mut self, text: &str) {
        self.write(text.as_bytes());
    }

    pub fn resize(&mut self, cols: u16, rows: u16) {
        self.terminal
            .resize_with(cols, rows, Some(&mut self.scrollback));
    }

    pub fn terminal(&self) -> &Terminal {
        &self.terminal
    }

    pub fn grid(&self) -> &Grid {
        &self.terminal.grid
    }

    pub fn scrollback(&self) -> &Scrollback {
        &self.scrollback
    }

    pub fn clear_dirty(&mut self) {
        self.terminal.grid.clear_dirty();
    }

    pub fn title(&self) -> &[u8] {
        self.terminal.title()
    }

    pub fn take_title_changed(&mut self) -> bool {
        self.terminal.take_title_changed()
    }

    pub fn take_response(&mut self) -> std::vec::Vec<u8> {
        let reply = self.terminal.response().to_vec();
        self.terminal.clear_response();
        reply
    }
}
