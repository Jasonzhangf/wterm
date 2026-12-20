//! Fixed-capacity scrollback ring buffer.

use crate::cell::Cell;
use crate::grid::MAX_COLS;

pub const MAX_SCROLLBACK_LINES: usize = 1000;

#[repr(C)]
#[derive(Clone, Copy)]
pub struct ScrollbackLine {
    pub cells: [Cell; MAX_COLS],
    pub len: u16,
}

impl ScrollbackLine {
    pub const ZEROED: Self = Self {
        cells: [Cell::ZEROED; MAX_COLS],
        len: 0,
    };
}

pub struct Scrollback {
    pub lines: [ScrollbackLine; MAX_SCROLLBACK_LINES],
    pub count: u32,
    pub write_pos: usize,
}

impl Scrollback {
    /// Const zero-initialized constructor for `static` BSS storage (keeps `.wasm` compact).
    pub const fn new_const() -> Self {
        Self {
            lines: [ScrollbackLine::ZEROED; MAX_SCROLLBACK_LINES],
            count: 0,
            write_pos: 0,
        }
    }

    /// Allocate a `Scrollback` directly on the heap without creating a ~3 MB stack temporary.
    #[cfg(feature = "std")]
    pub fn new_boxed() -> std::boxed::Box<Self> {
        let layout = std::alloc::Layout::new::<Self>();
        // SAFETY: `Scrollback` contains only plain integers/arrays; all-zero bytes are valid.
        // Active entries are written in full by `push` before being read via `get_line`.
        let ptr = unsafe { std::alloc::alloc_zeroed(layout) as *mut Self };
        if ptr.is_null() {
            std::alloc::handle_alloc_error(layout);
        }
        unsafe { std::boxed::Box::from_raw(ptr) }
    }

    /// Reset counters in-place without clearing the backing ring array.
    pub fn reset(&mut self) {
        self.count = 0;
        self.write_pos = 0;
    }

    pub fn push(&mut self, row: &[Cell], len: u16) {
        let copy_len = (len as usize).min(row.len()).min(MAX_COLS);
        let line = &mut self.lines[self.write_pos];
        line.cells[..copy_len].copy_from_slice(&row[..copy_len]);
        line.len = copy_len as u16;

        self.write_pos = (self.write_pos + 1) % MAX_SCROLLBACK_LINES;
        if (self.count as usize) < MAX_SCROLLBACK_LINES {
            self.count += 1;
        }
    }

    /// Return a scrollback line where `offset == 0` is the most recently pushed line.
    pub fn get_line(&self, offset: u32) -> Option<&ScrollbackLine> {
        if offset >= self.count {
            return None;
        }
        let idx = if (self.count as usize) < MAX_SCROLLBACK_LINES {
            (self.count - 1 - offset) as usize
        } else {
            (self.write_pos + MAX_SCROLLBACK_LINES - 1 - offset as usize) % MAX_SCROLLBACK_LINES
        };
        Some(&self.lines[idx])
    }
}
