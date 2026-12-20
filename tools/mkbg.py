import os
WAC = os.environ.get('WAC') or os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
import re,sys
bg=open(WAC+'/out/kaios_core.js').read()
bg=re.sub(r'(cachedUint8ArrayMemory0) === null \|\| \1\.byteLength === 0',r'\1 === null || \1.buffer !== wasm.memory.buffer',bg)
bg=re.sub(r'(cachedDataViewMemory0) === null \|\| \1\.buffer\.detached === true \|\| \(\1\.buffer\.detached === undefined && \1\.buffer !== wasm\.memory\.buffer\)',r'\1 === null || \1.buffer !== wasm.memory.buffer',bg)
assert 'buffer !== wasm.memory.buffer' in bg
bg=bg.replace('    return Object.assign(__wbg_init','''    exports.initFromAsm = function (asmFunc) {
        if (wasm !== undefined) return wasm;
        return __wbg_finalize_init({ exports: asmFunc(__wbg_get_imports()) }, null);
    };
    exports.memBytes = function () { return wasm && wasm.memory ? wasm.memory.buffer.byteLength : 0; };
    return Object.assign(__wbg_init''',1)
bg=bg.replace("let wasm_bindgen = (function","var wasm_bindgen = (typeof window !== 'undefined' ? window : self).wasm_bindgen = (function",1)
assert 'initFromAsm' in bg and 'self).wasm_bindgen' in bg
open('/tmp/bg.js','w').write(bg)
