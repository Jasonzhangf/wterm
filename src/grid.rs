//! Fixed-capacity terminal cell grid (`MAX_COLS x MAX_ROWS`).

use crate::cell::Cell;

pub const MAX_COLS: usize = 256;
pub const MAX_ROWS: usize = 256;

#[derive(Clone)]
pub struct Grid {
    pub cells: [[Cell; MAX_COLS]; MAX_ROWS],
    pub cols: u16,
    pub rows: u16,
    pub dirty: [u8; MAX_ROWS],
}

impl Grid {
    /// Const zero-initialized constructor for `static` BSS storage (keeps `.wasm` compact).
    /// Call `reset(cols, rows)` before reading cells.
    pub const fn new_const() -> Self {
        Self {
            cells: [[Cell::ZEROED; MAX_COLS]; MAX_ROWS],
            cols: 0,
            rows: 0,
            dirty: [0; MAX_ROWS],
        }
    }

    /// Allocate a `Grid` directly on the heap without creating a ~768 KB stack temporary.
    #[cfg(feature = "std")]
    pub fn new_boxed(cols: u16, rows: u16) -> std::boxed::Box<Self> {
        let layout = std::alloc::Layout::new::<Self>();
        // SAFETY: `Grid` contains only plain integers/arrays; all-zero bytes are valid.
        // `reset` immediately initializes all active cells to `Cell::BLANK`.
        let ptr = unsafe { std::alloc::alloc_zeroed(layout) as *mut Self };
        if ptr.is_null() {
            std::alloc::handle_alloc_error(layout);
        }
        let mut grid = unsafe { std::boxed::Box::from_raw(ptr) };
        grid.reset(cols, rows);
        grid
    }

    /// Reset dimensions and clear all active cells in-place.
    pub fn reset(&mut self, cols: u16, rows: u16) {
        self.cols = clamp_dim(cols, MAX_COLS);
        self.rows = clamp_dim(rows, MAX_ROWS);
        self.clear();
    }

    /// Copy `src` into `self` row-by-row to avoid large stack temporaries.
    pub fn copy_from(&mut self, src: &Grid) {
        let mut r = 0;
        while r < MAX_ROWS {
            self.cells[r] = src.cells[r];
            r += 1;
        }
        self.dirty = src.dirty;
        self.cols = src.cols;
        self.rows = src.rows;
    }

    #[inline]
    pub fn get_cell(&self, row: u16, col: u16) -> Cell {
        if row >= self.rows || col >= self.cols {
            return Cell::BLANK;
        }
        self.cells[row as usize][col as usize]
    }

    #[inline]
    pub fn set_cell(&mut self, row: u16, col: u16, cell: Cell) {
        if row >= self.rows || col >= self.cols {
            return;
        }
        self.cells[row as usize][col as usize] = cell;
        self.dirty[row as usize] = 1;
    }

    pub fn clear(&mut self) {
        let mut r = 0;
        while r < self.rows {
            self.clear_row(r);
            r += 1;
        }
    }

    pub fn clear_row(&mut self, row: u16) {
        if row >= self.rows {
            return;
        }
        let r = row as usize;
        let cols = self.cols as usize;
        let mut c = 0;
        while c < cols {
            self.cells[r][c] = Cell::BLANK;
            c += 1;
        }
        self.dirty[r] = 1;
    }

    pub fn clear_range(&mut self, row: u16, start_col: u16, end_col: u16) {
        if row >= self.rows {
            return;
        }
        let r = row as usize;
        let end = end_col.min(self.cols) as usize;
        let mut c = start_col as usize;
        while c < end {
            self.cells[r][c] = Cell::BLANK;
            c += 1;
        }
        self.dirty[r] = 1;
    }

    pub fn scroll_up(&mut self, top: u16, bottom: u16, count: u16) {
        if count == 0 || top >= bottom {
            return;
        }
        let bottom = bottom.min(self.rows);
        if top >= bottom {
            return;
        }
        let n = count.min(bottom - top);
        let mut row = top;
        while row + n < bottom {
            let dst = row as usize;
            let src = (row + n) as usize;
            self.cells[dst] = self.cells[src];
            self.dirty[dst] = 1;
            row += 1;
        }
        while row < bottom {
            self.clear_row(row);
            row += 1;
        }
    }

    pub fn scroll_down(&mut self, top: u16, bottom: u16, count: u16) {
        if count == 0 || top >= bottom {
            return;
        }
        let bottom = bottom.min(self.rows);
        if top >= bottom {
            return;
        }
        let n = count.min(bottom - top);
        let span = bottom - top - n;
        let mut i = 0;
        while i < span {
            let dst = (bottom - 1 - i) as usize;
            let src = dst - n as usize;
            self.cells[dst] = self.cells[src];
            self.dirty[dst] = 1;
            i += 1;
        }
        let mut row = top;
        while row < top + n {
            self.clear_row(row);
            row += 1;
        }
    }

    pub fn clear_dirty(&mut self) {
        let mut r = 0;
        while r < self.rows as usize {
            self.dirty[r] = 0;
            r += 1;
        }
    }

    pub fn mark_all_dirty(&mut self) {
        let mut r = 0;
        while r < self.rows as usize {
            self.dirty[r] = 1;
            r += 1;
        }
    }
}

#[inline]
pub(crate) fn clamp_dim(val: u16, max: usize) -> u16 {
    if val == 0 {
        1
    } else if (val as usize) > max {
        max as u16
    } else {
        val
    }
}
