// Split one wasm2asm "bare" asm.js engine into K asm.js modules that run as one engine.
//   node split10.js core.fixed.js outdir 10
// Each piece holds a contiguous run of the original functions (same order, so related code stays together).
// - Module globals ($a stack pointer etc.) live in shared JS storage: reads -> __g$a()|0, writes -> __s$a(v|0).
// - A call into another piece goes through an FFI trampoline: __x$name -> P[j].__e$name.
// - core.js keeps the original instantiate(): it builds the trampolines, instantiates the pieces in order
//   and merges their exports, so the rest of the engine sees exactly one module.
const acorn = require('/tmp/esb/node_modules/acorn'), fs = require('fs');
const [, , inp, outDir, Ks] = process.argv, K = +(Ks || 10);
const src = fs.readFileSync(inp, 'utf8');
const ast = acorn.parse(src, { ecmaVersion: 5 });
const mod = ast.body.find(n => n.type === 'FunctionDeclaration' && n.id.name === 'asmModule');
const body = mod.body.body;

// ---- header: stdlib/foreign imports and the int globals
const header = [], globals = {};
for (const st of body) {
  if (st.type !== 'VariableDeclaration') continue;
  for (const d of st.declarations) {
    const t = src.slice(d.init.start, d.init.end);
    if (/^(stdlib|foreign)\./.test(t) || /^new stdlib\.\w+\(heap\)$/.test(t)) header.push(d.id.name + '=' + t);
    else globals[d.id.name] = t;           // all int literals in this engine
  }
}
for (const v of Object.values(globals)) if (!/^-?\d+$/.test(v)) throw new Error('non-int global ' + v);
const funcs = body.filter(n => n.type === 'FunctionDeclaration');
const ret = body.find(n => n.type === 'ReturnStatement');
const exportsList = ret.argument.properties.map(p => [p.key.name || p.key.value, p.value.name]);

// ---- types of every function: params from their leading coercions, return from a return statement
const info = {};
function exprType(e) {
  if (!e) return 'v';
  if (e.type === 'UnaryExpression' && e.operator === '+') return 'd';
  if (e.type === 'CallExpression' && e.callee.name === 'F') return 'f';
  if (e.type === 'BinaryExpression' && (e.operator === '|' || e.operator === '>>>')) return 'i';
  if (e.type === 'Literal') return String(e.raw).includes('.') ? 'd' : 'i';
  return null;
}
for (const fn of funcs) {
  const ps = fn.params.map(p => p.name), pt = {};
  for (const st of fn.body.body) {
    if (st.type !== 'ExpressionStatement' || st.expression.type !== 'AssignmentExpression') break;
    const a = st.expression; if (!ps.includes(a.left.name)) break;
    pt[a.left.name] = exprType(a.right);
  }
  let rt = 'v';
  (function walk(n) {
    if (!n || typeof n.type !== 'string') return;
    if (n.type === 'ReturnStatement') { if (n.argument) { const t = exprType(n.argument); if (t) rt = t; } return; }
    if (n.type === 'FunctionDeclaration' && n !== fn) return;
    for (const k in n) { const v = n[k]; if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v.type === 'string') walk(v); }
  })(fn.body);
  info[fn.id.name] = { fn, params: ps.map(p => pt[p] || 'i'), ret: rt, size: fn.end - fn.start };
}

// ---- tiny functions are copied into every piece that calls them (no cross-piece call for them)
const DUPMAX = +(process.env.DUPMAX || 300), isDup = n => info[n].size <= DUPMAX && !/^(instantiate)$/.test(n);
// ---- partition: start contiguous (balanced by size), then move functions toward the piece they call
// most / are called from most (call-graph refinement), keeping every piece within CAP of the average size.
const total = funcs.reduce((s, f) => s + (isDup(f.id.name) ? 0 : f.end - f.start), 0), owner = {};
{ let k = 0, acc = 0; for (const f of funcs) { if (isDup(f.id.name)) { owner[f.id.name] = 0; continue; } if (acc >= total * (k + 1) / K && k < K - 1) k++; owner[f.id.name] = k; acc += f.end - f.start; } }
const adj = {}, calls = {};   // adj: name -> Map(neighbor -> call count), both directions; calls: direct callees
for (const f of funcs) { adj[f.id.name] = new Map(); calls[f.id.name] = new Set(); }
for (const f of funcs) {
  const me = f.id.name;
  (function walk(n) {
    if (!n || typeof n.type !== 'string') return;
    if (n.type === 'CallExpression' && n.callee.type === 'Identifier' && info[n.callee.name] && n.callee.name !== me) {
      const g = n.callee.name; calls[me].add(g); adj[me].set(g, (adj[me].get(g) || 0) + 1); adj[g].set(me, (adj[g].get(me) || 0) + 1);
    }
    for (const key in n) { if (key === 'type') continue; const v = n[key]; if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v.type === 'string') walk(v); }
  })(f.body);
}
const CAP = total / K * (+(process.env.CAP || 1.10));
const load = new Array(K).fill(0); for (const f of funcs) if (!isDup(f.id.name)) load[owner[f.id.name]] += f.end - f.start;
const cut = () => { let c = 0; for (const f of funcs) { if (isDup(f.id.name)) continue; for (const [g, w] of adj[f.id.name]) if (!isDup(g) && owner[g] !== owner[f.id.name]) c += w; } return c / 2; };
console.log('cross call edges before', cut());
for (let pass = 0; pass < (+process.env.PASSES || 12); pass++) {
  let moved = 0;
  for (const f of funcs) {
    const me = f.id.name, cur = owner[me], sz = f.end - f.start, w = new Array(K).fill(0);
    if (isDup(me)) continue;
    for (const [g, c] of adj[me]) if (!isDup(g)) w[owner[g]] += c;
    let best = cur;
    for (let p = 0; p < K; p++) if (p !== cur && w[p] > w[best] && load[p] + sz <= CAP) best = p;
    if (best !== cur) { owner[me] = best; load[cur] -= sz; load[best] += sz; moved++; }
  }
  if (!moved) break;
}
console.log('cross call edges after', cut(), 'loads', load.map(x => (x / 1024 | 0) + 'K').join(' '));
if (process.env.STATS) {
  const byCallee = {};
  for (const f of funcs) { const me = f.id.name; for (const [g, w] of adj[me]) if (owner[g] !== owner[me]) byCallee[g] = (byCallee[g] || 0) + w; }
  const top = Object.entries(byCallee).sort((a, b) => b[1] - a[1]);
  let acc = 0; const tot = top.reduce((s, x) => s + x[1], 0);
  top.slice(0, 400).forEach(([g, w], i) => { acc += w; if (i < 15 || i % 50 === 0) console.log(i, g, w, 'size', info[g].size, 'leaf', [...adj[g].keys()].length, 'cum%', (100 * acc / tot).toFixed(1)); });
  process.exit(0);
}

// ---- rewrite bodies
const needExport = Array.from({ length: K }, () => new Set());   // functions piece j must export for others
const needImport = Array.from({ length: K }, () => new Set());
const usesGlobal = Array.from({ length: K }, () => new Set());
const pieceText = Array.from({ length: K }, () => []);
const gR = n => '(__g' + n + '()|0)', gS = n => '__s' + n;

// which functions each piece holds: its own, plus copies of every tiny function reachable from them
const holds = Array.from({ length: K }, () => new Set());
for (const f of funcs) if (!isDup(f.id.name)) holds[owner[f.id.name]].add(f.id.name);
for (const ex of exportsList) { const fn = ex[1]; if (isDup(fn)) { owner[fn] = 0; holds[0].add(fn); } }   // exported tiny function: home in piece 0
for (let k = 0; k < K; k++) {
  const stack = [...holds[k]];
  while (stack.length) { const n = stack.pop(); for (const g of adj[n].keys()) if (isDup(g) && !holds[k].has(g) && callsOut(n, g)) { holds[k].add(g); stack.push(g); } }
}
function callsOut(n, g) { return calls[n].has(g); }
const local = (k, g) => holds[k].has(g);
for (let k = 0; k < K; k++) for (const f of funcs) { if (!holds[k].has(f.id.name)) continue;
  const edits = [];
  (function walk(n, parent) {
    if (!n || typeof n.type !== 'string') return;
    if (n.type === 'AssignmentExpression' && n.left.type === 'Identifier' && n.left.name in globals) {
      usesGlobal[k].add(n.left.name);
      walk(n.right, n);
      const stmt = parent && parent.type === 'ExpressionStatement';
      edits.push([n.start, n.right.start, (stmt ? '' : '(') + gS(n.left.name) + '(('], [n.right.end, n.end, ')|0)' + (stmt ? '' : '|0)')]);
      return;
    }
    if (n.type === 'Identifier' && n.name in globals) { usesGlobal[k].add(n.name); edits.push([n.start, n.end, gR(n.name)]); return; }
    if (n.type === 'CallExpression' && n.callee.type === 'Identifier' && info[n.callee.name] && !local(k, n.callee.name)) {
      const g = n.callee.name, t = info[g]; if (!holds[owner[g]].has(g)) throw new Error('cross target not held: ' + g); needImport[k].add(g); needExport[owner[g]].add(g);
      if (t.ret === 'f') edits.push([n.start, n.start, '+']);   // FFI can't return float: F(+call)
      n.arguments.forEach((a, i) => {
        const pt = t.params[i] || 'i';
        edits.push([a.start, a.start, pt === 'i' ? '((' : '+(']);   // before the argument's own edits
        walk(a, n);
        edits.push([a.end, a.end, pt === 'i' ? ')|0)' : ')']);
      });
      return;
    }
    for (const key in n) { if (key === 'type') continue; const v = n[key]; if (Array.isArray(v)) v.forEach(c => walk(c, n)); else if (v && typeof v.type === 'string') walk(v, n); }
  })(f.body, null);
  // apply edits (sorted by position, stable for equal starts in push order)
  edits.forEach((e, i) => e.push(i));
  edits.sort((a, b) => a[0] - b[0] || a[3] - b[3]);
  let out = '', pos = f.start;
  for (const [s, e, r] of edits) { if (s < pos) throw new Error('overlapping edit in ' + f.id.name); out += src.slice(pos, s) + r; pos = e; }
  out += src.slice(pos, f.end);
  pieceText[k].push(out);
}

// ---- write the pieces
fs.mkdirSync(outDir, { recursive: true });
const sizes = [];
for (let k = 0; k < K; k++) {
  const decl = header.slice();
  for (const g of usesGlobal[k]) decl.push('__g' + g + '=foreign.__g' + g, '__s' + g + '=foreign.__s' + g);
  for (const g of needImport[k]) decl.push(g + '=foreign.__x' + g);
  const exp = [];
  for (const [key, fname] of exportsList) if (owner[fname] === k && holds[k].has(fname)) exp.push(key + ':' + fname);
  for (const g of needExport[k]) exp.push('__e' + g + ':' + g);
  const txt = '(self.__kaiP=self.__kaiP||[])[' + k + ']=function(stdlib,foreign,heap){\'use asm\';var ' + decl.join(',') + ';' +
    pieceText[k].join('') + 'return{' + exp.join(',') + '}};\n';
  fs.writeFileSync(outDir + '/p' + k + '.js', txt);
  sizes.push(txt.length);
}

// ---- core.js: instantiate() with the piece glue in place of the single asmModule call
const inst = ast.body.find(n => n.type === 'FunctionDeclaration' && n.id.name === 'instantiate');
let core = src.slice(inst.start, inst.end);
const m = core.match(/(var )?x=asmModule\((\{[^}]*\}),f(?:,(\w+))?\);/);
if (!m) throw new Error('asmModule call not found');
const tramp = [];
const allCross = new Set(); needExport.forEach(s => s.forEach(g => allCross.add(g)));
for (const g of allCross) {
  const a = info[g].params.map((_, i) => 'a' + i).join(',');
  tramp.push('f.__x' + g + '=function(' + a + '){return P[' + owner[g] + '].__e' + g + '(' + a + ')}');
}
const gl = Object.entries(globals).map(([n, v]) => 'f.__g' + n + '=function(){return G.' + n.slice(1) + '};f.__s' + n +
  '=function(v){G.' + n.slice(1) + '=v;return v};G.' + n.slice(1) + '=' + v).join(';');
const glue = '' + (m[1] ? 'var ' : '') + 'x=null;var G={},P=[],S=' + m[2] + ',H=self.__kaiP||[];' + gl + ';' + tramp.join(';') +
  ';for(var k=0;k<' + K + ';k++){if(!H[k])throw new Error("engine piece "+k+" missing");P[k]=H[k](S,f' + (m[3] ? ',' + m[3] : '') + ');H[k]=null}' +
  'x={};for(k=0;k<' + K + ';k++)for(var e in P[k])if(e.indexOf("__e")!==0)x[e]=P[k][e];';
core = core.replace(m[0], () => glue);
fs.writeFileSync(outDir + '/core.js', core + '\n(typeof window!=="undefined"?window:self).__kaiAsm=instantiate;\n');
console.log('pieces', sizes.map(s => (s / 1024 | 0) + 'K').join(' '), '| cross-piece functions', allCross.size,
  '| core', (core.length / 1024 | 0) + 'K');
