//! Terminal grid cell definition with a C-compatible 12-byte layout.

pub const DEFAULT_COLOR: u16 = 256;

pub const FLAG_BOLD: u8 = 0x01;
pub const FLAG_DIM: u8 = 0x02;
pub const FLAG_ITALIC: u8 = 0x04;
pub const FLAG_UNDERLINE: u8 = 0x08;
pub const FLAG_BLINK: u8 = 0x10;
pub const FLAG_REVERSE: u8 = 0x20;
pub const FLAG_INVISIBLE: u8 = 0x40;
pub const FLAG_STRIKETHROUGH: u8 = 0x80;

pub const WIDTH_CONTINUATION: u8 = 0;
pub const WIDTH_SINGLE: u8 = 1;
pub const WIDTH_DOUBLE: u8 = 2;

/// 12-byte C-ABI cell so WASM hosts can read directly from linear memory.
#[repr(C)]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Cell {
    pub char: u32,
    pub fg: u16,
    pub bg: u16,
    pub flags: u8,
    pub width: u8,
    pub _pad2: u8,
    pub _pad3: u8,
}

impl Cell {
    pub const BYTE_SIZE: usize = core::mem::size_of::<Cell>();

    pub const BLANK: Self = Self {
        char: ' ' as u32,
        fg: DEFAULT_COLOR,
        bg: DEFAULT_COLOR,
        flags: 0,
        width: WIDTH_SINGLE,
        _pad2: 0,
        _pad3: 0,
    };

    /// All-zero cell used only for static BSS storage before `reset`/`init`.
    pub const ZEROED: Self = Self {
        char: 0,
        fg: 0,
        bg: 0,
        flags: 0,
        width: 0,
        _pad2: 0,
        _pad3: 0,
    };

    pub const fn new(char: u32, fg: u16, bg: u16, flags: u8, width: u8) -> Self {
        Self {
            char,
            fg,
            bg,
            flags,
            width,
            _pad2: 0,
            _pad3: 0,
        }
    }
}

impl Default for Cell {
    fn default() -> Self {
        Self::BLANK
    }
}

const _: () = assert!(core::mem::size_of::<Cell>() == 12);
