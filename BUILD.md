# WA Core 1.6.0 — source and build

WA Core is an unofficial WhatsApp client for KaiOS (2.5 and 3/4). It links as a second device
("Chrome on Windows") by QR code or phone-number code. The engine is Rust (whatsapp-rust) compiled to
**asm.js** and split into 10 pieces that run as one engine.

## What's in here

| Folder | What it is |
|---|---|
| `engine/` | The Rust source: the whatsapp-rust library (with `wacore`, `waproto`), plus `kaios-core/`, the WA Core engine crate (`src/lib.rs`, `src/extra.rs`, `src/more.rs`). `waproto/build.rs` adds `#[inline(never)]` to the generated protobuf code, which keeps functions small for asm.js. |
| `tools/wasm2asm-rs-master/` | The WebAssembly → asm.js converter **with two WA Core fixes** (`wasm2asm-fixes.patch`): it keeps the high half of 64-bit results returned by calls (without that the encryption tag was wrong and the QR never came), and it gives a fixed-size memory direct heap access (17–20× faster on KaiOS 2.5). |
| `tools/` | Build steps: `conv.sh` (wasm → asm.js), `fixasm.js` (asm.js validation fix), `split10.js` (10 pieces + glue), `mkbg.py`, `kaiload.js` (piece loader, "Use asm.js" setting, start-up safety net), `glue_addons.js` + `patchglue.py` (glue commands), `mkapp.sh`, `mkappjs.py`, `pack.sh`, `dropsec.py`. |
| `glue/whatsapp_rust.1.0.base.js` | The WA Core 1.0 glue (host, sockets, local server), which `mkapp.sh` patches. |
| `app/` | The app: `app.base.js` (the 1.0 app) + `extras.src.js` (all later features and the new interface), `app.css`, `index.html`, `sw.js`, `lib/bridge.js`, icons, both manifests (`manifest.webmanifest` for 3/4, `manifest.webapp.2.5` for 2.5), README. |
| `docs/` | Controls guide, screenshots, logo. |

## Tools you need

- Rust 1.97 with the `wasm32-unknown-unknown` target (`rustup target add wasm32-unknown-unknown`)
- wasm-bindgen CLI **0.2.129** → put it at `tools/wasm-bindgen-0.2.129-x86_64-unknown-linux-musl/wasm-bindgen`
- Binaryen **version_133** → `tools/binaryen-version_133/bin/wasm-opt`
- Node.js 18+ (`npm install` in this folder for acorn), Python 3, `zip`

## Build

```sh
export WAC=$PWD                      # this folder
npm install
# 1. the asm.js converter (with the 64-bit fix)
(cd tools/wasm2asm-rs-master && cargo build --release)
mkdir -p tools/w2a && ln -sfn ../wasm2asm-rs-master tools/w2a/wasm2asm-rs-master
# 2. the engine: fixed 48 MB memory (direct heap in asm.js), names kept (STRIP=false avoids a 350 KB merged function)
cd engine/kaios-core
CARGO_PROFILE_RELEASE_STRIP=false RUSTFLAGS='--cfg getrandom_backend="wasm_js" -C link-arg=--initial-memory=50331648 -C link-arg=--max-memory=50331648' \
  cargo build --release --target wasm32-unknown-unknown --target-dir $WAC/target
cd $WAC
# 3. wasm -> asm.js, split into 10 pieces, glue, app
tools/conv.sh
tools/mkapp.sh
python3 tools/mkappjs.py
# 4. the two install zips (in dist/)
tools/pack.sh
```

`conv.sh` runs: wasm-bindgen (`--target no-modules --keep-debug`) → `wasm-opt -g -Oz --converge` with the
lowering flags → `wasm2asm --format=bare --fast --assume-memory-alignment` → `fixasm.js`. Keeping names (`-g`) matters: without it the
optimizer merges small functions into one 350 KB function that costs +250 MB to compile on the phone.

## Notes

- Measured in Firefox 48 (the KaiOS 2.5 engine) on a desktop: first start about +137 MB above the browser,
  later starts about +114 MB (the fixed 48 MB memory is included). The engine's crypto runs 17–20× faster than 1.5.
- whatsapp-rust is MIT-licensed (see `engine/LICENSE`).
- Voice calls with sound are not in this version (see the README).
