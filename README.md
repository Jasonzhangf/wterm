# wterm

Pure Rust VT100/VT220/xterm terminal emulator core with zero external dependencies.

- Native library (`rlib`, default `std` feature): safe heap-backed `WTerm` and low-level `Terminal`, `Grid`, `Scrollback`, `Parser`, and `Cell` types.
- WebAssembly module (`cdylib`, `--no-default-features --features wasm-abi`): `#![no_std]` `wasm32-unknown-unknown` binary exposing the 26 flat C-ABI functions (`init`, `resizeTerminal`, `getWriteBuffer`, `writeBytes`, `getGridPtr`, `getDirtyPtr`, `clearDirty`, `getCursorRow`, `getCursorCol`, `getCursorVisible`, `getCols`, `getRows`, `getCursorKeysApp`, `getBracketedPaste`, `getUsingAltScreen`, `getTitlePtr`, `getTitleLen`, `getTitleChanged`, `getScrollbackCount`, `getScrollbackLine`, `getScrollbackLineLen`, `getResponsePtr`, `getResponseLen`, `clearResponse`, `getCellSize`, `getMaxCols`).

## Usage

### Native Rust

```rust
use wterm::WTerm;

let mut term = WTerm::new(80, 24);
term.write_str("Hello \x1b[31mWorld\x1b[0m\r\n");
assert_eq!(term.grid().get_cell(0, 0).char, 'H' as u32);
```

### Build WASM

```bash
rustup target add wasm32-unknown-unknown
cargo build --target wasm32-unknown-unknown --release --no-default-features --features wasm-abi
```

Output: `target/wasm32-unknown-unknown/release/wterm.wasm`.

## Verification

```bash
cargo fmt --check
cargo clippy --all-targets -- -D warnings
cargo clippy --target wasm32-unknown-unknown --no-default-features --features wasm-abi -- -D warnings
cargo test
cargo test --features wasm-abi -- --test-threads=1
```

## Cell Layout (`#[repr(C)]`, 12 bytes)

| Field | Type | Offset |
|---|---|---|
| `char` | `u32` | 0 |
| `fg` | `u16` | 4 |
| `bg` | `u16` | 6 |
| `flags` | `u8` | 8 |
| `width` | `u8` | 9 |
| `_pad2` | `u8` | 10 |
| `_pad3` | `u8` | 11 |

## License

MIT
