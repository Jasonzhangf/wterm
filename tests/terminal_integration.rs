use core::mem::{offset_of, size_of};
use wterm::cell::{
    Cell, DEFAULT_COLOR, FLAG_BLINK, FLAG_BOLD, FLAG_DIM, FLAG_INVISIBLE, FLAG_ITALIC,
    FLAG_REVERSE, FLAG_STRIKETHROUGH, FLAG_UNDERLINE, WIDTH_CONTINUATION, WIDTH_DOUBLE,
    WIDTH_SINGLE,
};
use wterm::grid::{MAX_COLS, MAX_ROWS};
use wterm::parser::{Action, Parser};
use wterm::scrollback::MAX_SCROLLBACK_LINES;
use wterm::{rgb_to_256, WTerm};

#[test]
fn cell_layout_matches_c_abi() {
    assert_eq!(size_of::<Cell>(), 12);
    assert_eq!(offset_of!(Cell, char), 0);
    assert_eq!(offset_of!(Cell, fg), 4);
    assert_eq!(offset_of!(Cell, bg), 6);
    assert_eq!(offset_of!(Cell, flags), 8);
    assert_eq!(offset_of!(Cell, width), 9);
}

#[test]
fn basic_print_and_cursor_advance() {
    let mut t = WTerm::new(80, 24);
    t.write_str("Hello");
    assert_eq!(t.grid().get_cell(0, 0).char, 'H' as u32);
    assert_eq!(t.grid().get_cell(0, 1).char, 'e' as u32);
    assert_eq!(t.grid().get_cell(0, 4).char, 'o' as u32);
    assert_eq!(t.terminal().cursor_col, 5);
    assert_eq!(t.terminal().cursor_row, 0);
}

#[test]
fn linefeed_carriage_return_and_lnm() {
    let mut t = WTerm::new(80, 24);
    t.write_str("AB\r\nCD");
    assert_eq!(t.grid().get_cell(0, 0).char, 'A' as u32);
    assert_eq!(t.grid().get_cell(0, 1).char, 'B' as u32);
    assert_eq!(t.grid().get_cell(1, 0).char, 'C' as u32);
    assert_eq!(t.grid().get_cell(1, 1).char, 'D' as u32);
    assert_eq!(t.terminal().cursor_row, 1);
    assert_eq!(t.terminal().cursor_col, 2);

    t.write_str("\x1b[?20h\nX");
    assert_eq!(t.grid().get_cell(2, 0).char, 'X' as u32);
}

#[test]
fn cursor_movement_csi_variants() {
    let mut t = WTerm::new(80, 24);
    t.write_str("\x1b[5;10H");
    assert_eq!(t.terminal().cursor_row, 4);
    assert_eq!(t.terminal().cursor_col, 9);

    t.write_str("\x1b[2A\x1b[3C\x1b[1B\x1b[2D");
    assert_eq!(t.terminal().cursor_row, 3);
    assert_eq!(t.terminal().cursor_col, 10);

    t.write_str("\x1b[2E");
    assert_eq!(t.terminal().cursor_row, 5);
    assert_eq!(t.terminal().cursor_col, 0);

    t.write_str("\x1b[1F");
    assert_eq!(t.terminal().cursor_row, 4);
    assert_eq!(t.terminal().cursor_col, 0);

    t.write_str("\x1b[7G\x1b[3d\x1b[2a\x1b[4e\x1b[12`\x1b[2;4f");
    assert_eq!(t.terminal().cursor_row, 1);
    assert_eq!(t.terminal().cursor_col, 3);
}

#[test]
fn sgr_colors_flags_and_extended_rgb() {
    let mut t = WTerm::new(80, 24);
    t.write_str("\x1b[31mR\x1b[0mN");
    assert_eq!(t.grid().get_cell(0, 0).fg, 1);
    assert_eq!(t.grid().get_cell(0, 1).fg, DEFAULT_COLOR);

    let all_flags = "\x1b[1;2;3;4;5;7;8;9mA";
    t.write_str(all_flags);
    let cell = t.grid().get_cell(0, 2);
    assert_eq!(
        cell.flags,
        FLAG_BOLD
            | FLAG_DIM
            | FLAG_ITALIC
            | FLAG_UNDERLINE
            | FLAG_BLINK
            | FLAG_REVERSE
            | FLAG_INVISIBLE
            | FLAG_STRIKETHROUGH
    );

    t.write_str("\x1b[22;23;24;25;27;28;29mB");
    assert_eq!(t.grid().get_cell(0, 3).flags, 0);

    t.write_str("\x1b[92;104mC\x1b[38;5;208;48;5;17mD\x1b[38;2;255;0;0;48;2;128;128;128mE");
    let c = t.grid().get_cell(0, 4);
    assert_eq!(c.fg, 10);
    assert_eq!(c.bg, 12);
    let d = t.grid().get_cell(0, 5);
    assert_eq!(d.fg, 208);
    assert_eq!(d.bg, 17);
    let e = t.grid().get_cell(0, 6);
    assert_eq!(e.fg, rgb_to_256(255, 0, 0));
    assert_eq!(e.bg, rgb_to_256(128, 128, 128));
}

#[test]
fn erase_display_line_and_chars() {
    let mut t = WTerm::new(80, 5);
    t.write_str("ABCDE\x1b[1;3H\x1b[J");
    assert_eq!(t.grid().get_cell(0, 0).char, 'A' as u32);
    assert_eq!(t.grid().get_cell(0, 1).char, 'B' as u32);
    assert_eq!(t.grid().get_cell(0, 2).char, ' ' as u32);

    t.write_str("\x1b[1;1H12345\x1b[1;3H\x1b[1K");
    assert_eq!(t.grid().get_cell(0, 0).char, ' ' as u32);
    assert_eq!(t.grid().get_cell(0, 2).char, ' ' as u32);
    assert_eq!(t.grid().get_cell(0, 3).char, '4' as u32);

    t.write_str("\x1b[1;4H\x1b[1X");
    assert_eq!(t.grid().get_cell(0, 3).char, ' ' as u32);
    assert_eq!(t.grid().get_cell(0, 4).char, '5' as u32);

    for i in 0..8 {
        t.write_str(&format!("S{i}\r\n"));
    }
    assert!(t.scrollback().count > 0);
    t.write_str("\x1b[3J");
    assert_eq!(t.scrollback().count, 0);
}

#[test]
fn insert_delete_lines_chars_and_blanks() {
    let mut t = WTerm::new(10, 4);
    t.write_str("AA\r\nBB\r\nCC\r\nDD");
    t.write_str("\x1b[2;1H\x1b[1L");
    assert_eq!(t.grid().get_cell(0, 0).char, 'A' as u32);
    assert_eq!(t.grid().get_cell(1, 0).char, ' ' as u32);
    assert_eq!(t.grid().get_cell(2, 0).char, 'B' as u32);
    assert_eq!(t.grid().get_cell(3, 0).char, 'C' as u32);

    t.write_str("\x1b[2;1H\x1b[1M");
    assert_eq!(t.grid().get_cell(1, 0).char, 'B' as u32);
    assert_eq!(t.grid().get_cell(2, 0).char, 'C' as u32);

    t.write_str("\x1b[1;1H12345\x1b[1;2H\x1b[2@");
    assert_eq!(t.grid().get_cell(0, 0).char, '1' as u32);
    assert_eq!(t.grid().get_cell(0, 1).char, ' ' as u32);
    assert_eq!(t.grid().get_cell(0, 2).char, ' ' as u32);
    assert_eq!(t.grid().get_cell(0, 3).char, '2' as u32);

    t.write_str("\x1b[1;2H\x1b[2P");
    assert_eq!(t.grid().get_cell(0, 1).char, '2' as u32);
}

#[test]
fn scroll_on_linefeed_and_scroll_region() {
    let mut t = WTerm::new(80, 3);
    t.write_str("L1\r\nL2\r\nL3\r\nL4");
    assert_eq!(t.grid().get_cell(0, 0).char, 'L' as u32);
    assert_eq!(t.grid().get_cell(0, 1).char, '2' as u32);

    let mut r = WTerm::new(10, 4);
    r.write_str("R0\r\nR1\r\nR2\r\nR3");
    r.write_str("\x1b[2;3r\x1b[3;1H\n");
    assert_eq!(r.grid().get_cell(0, 1).char, '0' as u32);
    assert_eq!(r.grid().get_cell(1, 1).char, '2' as u32);
    assert_eq!(r.grid().get_cell(2, 0).char, ' ' as u32);
    assert_eq!(r.grid().get_cell(3, 1).char, '3' as u32);

    r.write_str("\x1b[2;1H\x1bM");
    assert_eq!(r.grid().get_cell(1, 0).char, ' ' as u32);
    assert_eq!(r.grid().get_cell(2, 1).char, '2' as u32);
}

#[test]
fn wrap_pending_and_wide_chars() {
    let mut t = WTerm::new(5, 3);
    t.write_str("12345");
    assert!(t.terminal().wrap_pending);
    assert_eq!(t.terminal().cursor_row, 0);
    t.write_str("6");
    assert_eq!(t.terminal().cursor_row, 1);
    assert_eq!(t.terminal().cursor_col, 1);

    let mut w = WTerm::new(10, 3);
    w.write_str("你A");
    assert_eq!(w.grid().get_cell(0, 0).char, '你' as u32);
    assert_eq!(w.grid().get_cell(0, 0).width, WIDTH_DOUBLE);
    assert_eq!(w.grid().get_cell(0, 1).width, WIDTH_CONTINUATION);
    assert_eq!(w.grid().get_cell(0, 2).char, 'A' as u32);
    assert_eq!(w.terminal().cursor_col, 3);

    // Overwriting a wide cell with narrow text clears continuation artifact.
    let mut ow = WTerm::new(10, 3);
    ow.write_str("你\rA");
    assert_eq!(ow.grid().get_cell(0, 0).char, 'A' as u32);
    assert_eq!(ow.grid().get_cell(0, 0).width, WIDTH_SINGLE);
    assert_eq!(ow.grid().get_cell(0, 1).width, WIDTH_SINGLE);
    assert_eq!(ow.grid().get_cell(0, 1).char, ' ' as u32);

    // Wide char on last column wraps to next line when auto_wrap is enabled.
    let mut edge = WTerm::new(5, 3);
    edge.write_str("1234你");
    assert_eq!(edge.grid().get_cell(1, 0).char, '你' as u32);
    assert_eq!(edge.grid().get_cell(1, 0).width, WIDTH_DOUBLE);
    assert_eq!(edge.grid().get_cell(1, 1).width, WIDTH_CONTINUATION);
}

#[test]
fn alternate_screen_and_modes() {
    let mut t = WTerm::new(80, 24);
    assert!(!t.terminal().cursor_keys_app);
    assert!(!t.terminal().bracketed_paste);
    assert!(!t.terminal().using_alt_screen);

    t.write_str("\x1b[?1h\x1b[?2004h");
    assert!(t.terminal().cursor_keys_app);
    assert!(t.terminal().bracketed_paste);

    t.write_str("main screen");
    let saved_row = t.terminal().cursor_row;
    let saved_col = t.terminal().cursor_col;

    t.write_str("\x1b[?1049h");
    assert!(t.terminal().using_alt_screen);
    assert_eq!(t.grid().get_cell(0, 0).char, ' ' as u32);
    t.write_str("alt screen");

    t.write_str("\x1b[?1049l");
    assert!(!t.terminal().using_alt_screen);
    assert_eq!(t.grid().get_cell(0, 0).char, 'm' as u32);
    assert_eq!(t.terminal().cursor_row, saved_row);
    assert_eq!(t.terminal().cursor_col, saved_col);
}

#[test]
fn scrollback_ring_buffer_and_resize() {
    let mut t = WTerm::new(80, 3);
    t.write_str("L1\r\nL2\r\nL3\r\nL4\r\nL5");
    assert_eq!(t.scrollback().count, 2);
    let newest = t.scrollback().get_line(0).unwrap();
    assert_eq!(newest.cells[0].char, 'L' as u32);
    assert_eq!(newest.cells[1].char, '2' as u32);

    // Overflow past MAX_SCROLLBACK_LINES.
    let mut big = WTerm::new(10, 2);
    for i in 0..(MAX_SCROLLBACK_LINES + 25) {
        big.write_str(&format!("X{i:04}\r\n"));
    }
    assert_eq!(big.scrollback().count as usize, MAX_SCROLLBACK_LINES);
    assert!(big
        .scrollback()
        .get_line(MAX_SCROLLBACK_LINES as u32)
        .is_none());

    // Resize preserves content and shrinks bottom rows into scrollback.
    let mut r = WTerm::new(80, 4);
    r.write_str("TOP\r\nR1\r\nR2\r\nBOT");
    r.resize(40, 2);
    assert_eq!(r.terminal().cols, 40);
    assert_eq!(r.terminal().rows, 2);
    assert_eq!(r.grid().get_cell(0, 0).char, 'T' as u32);
    assert_eq!(r.scrollback().count, 2);
    let pushed = r.scrollback().get_line(0).unwrap();
    assert_eq!(pushed.cells[0].char, 'B' as u32);
}

#[test]
fn osc_title_dsr_tabs_decaln_and_resets() {
    let mut t = WTerm::new(80, 24);
    assert!(!t.take_title_changed());
    t.write_str("\x1b]0;My Title\x07");
    assert_eq!(t.title(), b"My Title");
    assert!(t.take_title_changed());
    assert!(!t.take_title_changed());

    // OSC terminated by ST (ESC \)
    t.write_str("\x1b]2;Second\x1b\\");
    assert_eq!(t.title(), b"Second");

    // DSR 6 -> CPR
    t.write_str("\x1b[3;7H\x1b[6n");
    assert_eq!(t.take_response(), b"\x1b[3;7R");
    assert!(t.take_response().is_empty());

    // Tab stops: clear all, set at col 5, tab to col 5.
    t.write_str("\x1b[3g\x1b[1;6H\x1bH\x1b[1;1H\t");
    assert_eq!(t.terminal().cursor_col, 5);

    // DECALN fills screen with 'E'.
    t.write_str("\x1b#8");
    assert_eq!(t.grid().get_cell(0, 0).char, 'E' as u32);
    assert_eq!(t.grid().get_cell(23, 79).char, 'E' as u32);

    // Soft reset restores defaults without clearing grid.
    t.write_str("\x1b[?25l\x1b[31m\x1b[!p");
    assert!(t.terminal().cursor_visible);
    assert_eq!(t.terminal().current_fg, DEFAULT_COLOR);
    assert_eq!(t.grid().get_cell(0, 0).char, 'E' as u32);

    // Full reset clears grid.
    t.write_str("\x1bc");
    assert_eq!(t.grid().get_cell(0, 0).char, ' ' as u32);
}

#[test]
fn parser_utf8_and_recovery() {
    let mut p = Parser::new();
    // 2-byte 'é' (U+00E9)
    assert_eq!(p.feed(0xC3), Action::None);
    assert_eq!(p.feed(0xA9), Action::Print);
    assert_eq!(p.print_char, 'é' as u32);

    // 3-byte '你' (U+4F60)
    assert_eq!(p.feed(0xE4), Action::None);
    assert_eq!(p.feed(0xBD), Action::None);
    assert_eq!(p.feed(0xA0), Action::Print);
    assert_eq!(p.print_char, '你' as u32);

    // 4-byte '😀' (U+1F600)
    assert_eq!(p.feed(0xF0), Action::None);
    assert_eq!(p.feed(0x9F), Action::None);
    assert_eq!(p.feed(0x98), Action::None);
    assert_eq!(p.feed(0x80), Action::Print);
    assert_eq!(p.print_char, '😀' as u32);

    // Invalid continuation reprocesses ASCII byte cleanly.
    assert_eq!(p.feed(0xE4), Action::None);
    assert_eq!(p.feed(b'A'), Action::Print);
    assert_eq!(p.print_char, 'A' as u32);
}

#[test]
fn constants_match_legacy_contract() {
    assert_eq!(MAX_COLS, 256);
    assert_eq!(MAX_ROWS, 256);
    assert_eq!(MAX_SCROLLBACK_LINES, 1000);
}

#[cfg(feature = "wasm-abi")]
#[test]
fn wasm_abi_round_trip() {
    use wterm::wasm_api::*;
    assert_eq!(getCellSize(), 12);
    assert_eq!(getMaxCols(), 256);

    init(80, 24);
    assert_eq!(getCols(), 80);
    assert_eq!(getRows(), 24);

    let payload = b"Hello \xE4\xBD\xA0\x1b[31mR\x1b[0m\x1b]0;AbiTitle\x07\x1b[6n";
    unsafe {
        let buf = getWriteBuffer();
        core::ptr::copy_nonoverlapping(payload.as_ptr(), buf, payload.len());
    }
    writeBytes(payload.len() as u32);

    unsafe {
        let grid = getGridPtr() as *const Cell;
        assert_eq!((*grid).char, 'H' as u32);
        let cjk = *grid.add(6);
        assert_eq!(cjk.char, '你' as u32);
        assert_eq!(cjk.width, WIDTH_DOUBLE);
        assert_eq!((*grid.add(7)).width, WIDTH_CONTINUATION);
        let red = *grid.add(8);
        assert_eq!(red.char, 'R' as u32);
        assert_eq!(red.fg, 1);

        let title = core::slice::from_raw_parts(getTitlePtr(), getTitleLen() as usize);
        assert_eq!(title, b"AbiTitle");
        assert_eq!(getTitleChanged(), 1);
        assert_eq!(getTitleChanged(), 0);

        let resp = core::slice::from_raw_parts(getResponsePtr(), getResponseLen() as usize);
        assert_eq!(resp, b"\x1b[1;10R");
        clearResponse();
        assert_eq!(getResponseLen(), 0);
    }

    assert_eq!(getCursorRow(), 0);
    assert_eq!(getCursorCol(), 9);
    assert_eq!(getCursorVisible(), 1);
    assert_eq!(getUsingAltScreen(), 0);
}
