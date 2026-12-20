//! Pure Rust VT100/VT220/xterm terminal emulator core.
//!
//! Compiles both as a native Rust library (`rlib`, default `std` feature) and as a
//! zero-dependency `#![no_std]` `wasm32-unknown-unknown` module (`cdylib`, `wasm-abi` feature).

#![cfg_attr(not(feature = "std"), no_std)]

pub mod cell;
pub mod grid;
pub mod parser;
pub mod scrollback;
pub mod terminal;

#[cfg(any(target_arch = "wasm32", feature = "wasm-abi"))]
pub mod wasm_api;

pub use cell::Cell;
pub use grid::{Grid, MAX_COLS, MAX_ROWS};
pub use parser::{Action, Parser, State};
pub use scrollback::{Scrollback, ScrollbackLine, MAX_SCROLLBACK_LINES};
pub use terminal::{is_wide_codepoint, rgb_to_256, Terminal};

#[cfg(feature = "std")]
pub use terminal::WTerm;

#[cfg(all(target_arch = "wasm32", not(feature = "std")))]
#[panic_handler]
fn panic(_info: &core::panic::PanicInfo) -> ! {
    core::arch::wasm32::unreachable()
}
