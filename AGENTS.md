# wterm Agent Rules

## Scope
- `wterm` is a zero-dependency pure Rust terminal emulator core (`rlib` + `#![no_std]` `wasm32-unknown-unknown` `cdylib`).
- Legacy Zig sources and TypeScript/npm packages have been removed. Do not reintroduce `package.json`, `pnpm`, or `build.zig`.

## Architecture
- `src/cell.rs`: 12-byte `#[repr(C)]` `Cell` layout and attribute/width constants.
- `src/grid.rs`: fixed `MAX_COLS x MAX_ROWS` (`256 x 256`) `Grid`. Avoid creating `Grid` by value on the stack; use `Grid::new_boxed`, `Grid::reset`, and `Grid::copy_from`.
- `src/scrollback.rs`: fixed `MAX_SCROLLBACK_LINES` (`1000`) ring buffer. Use `Scrollback::new_boxed` on native targets; `offset == 0` is the newest line.
- `src/parser.rs`: table-driven VT500/UTF-8 streaming byte parser (`UTF8_LEAD_TABLE`, `ESCAPE_TABLE`, `CSI_PARAM_TABLE`).
- `src/terminal.rs`: table-driven VT100/VT220/xterm terminal engine (`WIDE_RANGES`, `C0_CONTROL_TABLE`, `ESC_DISPATCH_TABLE`, `CSI_DISPATCH_TABLE`, `DEC_MODE_TABLE`, `SGR_FLAG_RULES`) and safe heap-backed `WTerm` wrapper (`std` feature).
- `src/wasm_api.rs`: 26 flat C-ABI exports compiled under `target_arch = "wasm32"` or `feature = "wasm-abi"`.

## Remotes
- Push changes only to `jason` (`https://github.com/Jasonzhangf/wterm.git`). Never push to `origin` (`vercel-labs/wterm`).

## Verification Gates
- `cargo fmt --check`
- `cargo clippy --all-targets -- -D warnings`
- `cargo clippy --target wasm32-unknown-unknown --no-default-features --features wasm-abi -- -D warnings`
- `cargo test`
- `cargo test --features wasm-abi -- --test-threads=1`
- `cargo build --target wasm32-unknown-unknown --release --no-default-features --features wasm-abi`
