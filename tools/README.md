# tools/ — the build

Run in this order (details in [BUILD.md](../BUILD.md)):

| Step | Script | What it does |
|---|---|---|
| 1 | `conv.sh` | wasm-bindgen → `wasm-opt -g -Oz` → **wasm2asm** → `fixasm.js`: turns the Rust engine into one asm.js module |
| 2 | `mkapp.sh` | `split10.js` cuts it into 10 asm.js pieces + glue, `mkbg.py` prepares the bindings, `patchglue.py` adds the WA Core commands (`glue_addons.js`), `kaiload.js` is the piece loader |
| 3 | `mkappjs.py` | Builds `app/app.js` from `app.base.js` + `extras.src.js` |
| 4 | `pack.sh` | Makes the KaiOS 3/4 zip and the KaiOS 2.5 OmniSD zip in `dist/` |

`wasm2asm-rs-master/` is the WebAssembly → asm.js converter **with our 64-bit fix** (`wasm2asm-i64-fix.patch`).
Without that fix the encryption tag comes out wrong and the QR code never arrives.
