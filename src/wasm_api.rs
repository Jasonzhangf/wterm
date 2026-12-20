//! Flat C-ABI WASM exports matching the legacy `src/wasm_api.zig` contract.

use core::cell::UnsafeCell;

use crate::cell::Cell;
use crate::grid::{clamp_dim, Grid, MAX_COLS, MAX_ROWS};
use crate::scrollback::Scrollback;
use crate::terminal::Terminal;

const WRITE_BUF_LEN: usize = 65536;
const SCROLLBACK_LINE_BYTES: usize = MAX_COLS * Cell::BYTE_SIZE;

struct SyncCell<T>(UnsafeCell<T>);

// SAFETY: `wasm32-unknown-unknown` is single-threaded. Native `wasm-abi` tests run with
// `--test-threads=1`.
unsafe impl<T> Sync for SyncCell<T> {}

impl<T> SyncCell<T> {
    const fn new(value: T) -> Self {
        Self(UnsafeCell::new(value))
    }

    #[allow(clippy::mut_from_ref)]
    #[inline]
    unsafe fn get_mut(&self) -> &mut T {
        &mut *self.0.get()
    }

    #[inline]
    unsafe fn get(&self) -> &T {
        &*self.0.get()
    }
}

static TERMINAL: SyncCell<Terminal> = SyncCell::new(Terminal::new_const());
static ALT_GRID: SyncCell<Grid> = SyncCell::new(Grid::new_const());
static SCROLLBACK: SyncCell<Scrollback> = SyncCell::new(Scrollback::new_const());
static INPUT_BUFFER: SyncCell<[u8; WRITE_BUF_LEN]> = SyncCell::new([0; WRITE_BUF_LEN]);
static EMPTY_SCROLLBACK_LINE: SyncCell<[u8; SCROLLBACK_LINE_BYTES]> =
    SyncCell::new([0; SCROLLBACK_LINE_BYTES]);

// -- Lifecycle --

#[no_mangle]
pub extern "C" fn init(cols: u32, rows: u32) {
    let c = clamp_dim(cols.min(u16::MAX as u32) as u16, MAX_COLS);
    let r = clamp_dim(rows.min(u16::MAX as u32) as u16, MAX_ROWS);
    unsafe {
        TERMINAL.get_mut().reset(c, r);
        ALT_GRID.get_mut().reset(c, r);
        SCROLLBACK.get_mut().reset();
    }
}

#[no_mangle]
pub extern "C" fn resizeTerminal(cols: u32, rows: u32) {
    let c = clamp_dim(cols.min(u16::MAX as u32) as u16, MAX_COLS);
    let r = clamp_dim(rows.min(u16::MAX as u32) as u16, MAX_ROWS);
    unsafe {
        TERMINAL
            .get_mut()
            .resize_with(c, r, Some(SCROLLBACK.get_mut()));
    }
}

// -- Input --

#[no_mangle]
pub extern "C" fn getWriteBuffer() -> *mut u8 {
    unsafe { INPUT_BUFFER.get_mut().as_mut_ptr() }
}

#[no_mangle]
pub extern "C" fn writeBytes(len: u32) {
    let total = (len as usize).min(WRITE_BUF_LEN);
    // Copy in small chunks so no shared reference into `INPUT_BUFFER` overlaps mutation.
    let mut chunk = [0u8; 256];
    let mut offset = 0usize;
    while offset < total {
        let end = (offset + chunk.len()).min(total);
        let n = end - offset;
        unsafe {
            let src = INPUT_BUFFER.get();
            chunk[..n].copy_from_slice(&src[offset..end]);
            TERMINAL.get_mut().write_with(
                &chunk[..n],
                Some(SCROLLBACK.get_mut()),
                Some(ALT_GRID.get_mut()),
            );
        }
        offset = end;
    }
}

// -- Grid data --

#[no_mangle]
pub extern "C" fn getGridPtr() -> *const u8 {
    unsafe { TERMINAL.get().grid.cells.as_ptr() as *const u8 }
}

#[no_mangle]
pub extern "C" fn getDirtyPtr() -> *const u8 {
    unsafe { TERMINAL.get().grid.dirty.as_ptr() }
}

#[no_mangle]
pub extern "C" fn clearDirty() {
    unsafe {
        TERMINAL.get_mut().grid.clear_dirty();
    }
}

// -- Terminal state --

#[no_mangle]
pub extern "C" fn getCursorRow() -> u32 {
    unsafe { TERMINAL.get().cursor_row as u32 }
}

#[no_mangle]
pub extern "C" fn getCursorCol() -> u32 {
    unsafe { TERMINAL.get().cursor_col as u32 }
}

#[no_mangle]
pub extern "C" fn getCursorVisible() -> u32 {
    unsafe { u32::from(TERMINAL.get().cursor_visible) }
}

#[no_mangle]
pub extern "C" fn getCols() -> u32 {
    unsafe { TERMINAL.get().cols as u32 }
}

#[no_mangle]
pub extern "C" fn getRows() -> u32 {
    unsafe { TERMINAL.get().rows as u32 }
}

#[no_mangle]
pub extern "C" fn getCursorKeysApp() -> u32 {
    unsafe { u32::from(TERMINAL.get().cursor_keys_app) }
}

#[no_mangle]
pub extern "C" fn getBracketedPaste() -> u32 {
    unsafe { u32::from(TERMINAL.get().bracketed_paste) }
}

#[no_mangle]
pub extern "C" fn getUsingAltScreen() -> u32 {
    unsafe { u32::from(TERMINAL.get().using_alt_screen) }
}

// -- Title --

#[no_mangle]
pub extern "C" fn getTitlePtr() -> *const u8 {
    unsafe { TERMINAL.get().title_buf.as_ptr() }
}

#[no_mangle]
pub extern "C" fn getTitleLen() -> u32 {
    unsafe { TERMINAL.get().title_len as u32 }
}

#[no_mangle]
pub extern "C" fn getTitleChanged() -> u32 {
    unsafe { u32::from(TERMINAL.get_mut().take_title_changed()) }
}

// -- Scrollback --

#[no_mangle]
pub extern "C" fn getScrollbackCount() -> u32 {
    unsafe { SCROLLBACK.get().count }
}

#[no_mangle]
pub extern "C" fn getScrollbackLine(offset: u32) -> *const u8 {
    unsafe {
        if let Some(line) = SCROLLBACK.get().get_line(offset) {
            line.cells.as_ptr() as *const u8
        } else {
            EMPTY_SCROLLBACK_LINE.get().as_ptr()
        }
    }
}

#[no_mangle]
pub extern "C" fn getScrollbackLineLen(offset: u32) -> u32 {
    unsafe {
        SCROLLBACK
            .get()
            .get_line(offset)
            .map_or(0, |l| l.len as u32)
    }
}

// -- Response buffer (for DSR replies) --

#[no_mangle]
pub extern "C" fn getResponsePtr() -> *const u8 {
    unsafe { TERMINAL.get().response_buf.as_ptr() }
}

#[no_mangle]
pub extern "C" fn getResponseLen() -> u32 {
    unsafe { TERMINAL.get().response_len as u32 }
}

#[no_mangle]
pub extern "C" fn clearResponse() {
    unsafe {
        TERMINAL.get_mut().clear_response();
    }
}

// -- Constants --

#[no_mangle]
pub extern "C" fn getCellSize() -> u32 {
    Cell::BYTE_SIZE as u32
}

#[no_mangle]
pub extern "C" fn getMaxCols() -> u32 {
    MAX_COLS as u32
}
