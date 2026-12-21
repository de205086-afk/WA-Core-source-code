#!/bin/bash
# WA Core build step. WAC = the unpacked source folder (default: the folder above tools/).
WAC=${WAC:-$(cd "$(dirname "$0")/.." && pwd)}; export WAC
set -e
T=$WAC/tools; O=${O:-$WAC/out}; B=$T/binaryen-version_133/bin
W=${W:-$WAC/target/wasm32-unknown-unknown/release/kaios_core.wasm}
python3 $WAC/tools/dropsec.py "$W" $O/kaios_core.wasm 2>/dev/null || cp "$W" $O/kaios_core.wasm
$T/wasm-bindgen-0.2.129-x86_64-unknown-linux-musl/wasm-bindgen $O/kaios_core.wasm --target no-modules --no-typescript --keep-debug --out-dir $O
$B/wasm-opt -g $O/kaios_core_bg.wasm --enable-bulk-memory --enable-sign-ext --enable-nontrapping-float-to-int --enable-mutable-globals --enable-reference-types --enable-multivalue --llvm-memory-copy-fill-lowering --signext-lowering --llvm-nontrapping-fptoint-lowering -Oz --converge -o $O/lowered.wasm
$T/w2a/wasm2asm-rs-master/target/release/wasm2asm $O/lowered.wasm --format=bare --max-total-ir=0 ${W2A_EXTRA:---fast --assume-memory-alignment} -o $O/core.asm.js
node $T/fixasm.js $O/core.asm.js $O/core.fixed.js
ls -l $O/lowered.wasm $O/core.fixed.js | awk '{print $5,$9}'
