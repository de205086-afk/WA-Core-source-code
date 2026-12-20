// Fix wasm2asm output so it validates as asm.js: any -(x|0) not already followed by |0 is "intish",
// which assignments, returns, call arguments and conditionals reject. Wrap it as (-(x|0)|0).
const acorn=require('acorn'), w=require('acorn-walk'), fs=require('fs');
const [,, inp, out]=process.argv; const src=fs.readFileSync(inp,'utf8'); const ast=acorn.parse(src,{ecmaVersion:5});
let mod=null; w.simple(ast,{FunctionDeclaration(f){ if(!mod&&f.body.body[0]&&f.body.body[0].expression&&f.body.body[0].expression.value==='use asm') mod=f; }});
const edits=[]; const isInt=n=>n.type==='BinaryExpression'&&n.operator==='|'&&n.right.type==='Literal'&&n.right.value===0;
w.ancestor(mod,{UnaryExpression(n,anc){ if(n.operator!=='-'||!isInt(n.argument)) return;
  const p=anc[anc.length-2]; if(p&&p.type==='BinaryExpression'&&p.operator==='|'&&p.left===n&&p.right.type==='Literal'&&p.right.value===0) return;
  edits.push([n.start,n.end]); }});
edits.sort((a,b)=>a[0]-b[0]); const parts=[]; let pos=0;
for(const [s,e] of edits){ parts.push(src.slice(pos,s),'('+src.slice(s,e)+'|0)'); pos=e; }
parts.push(src.slice(pos)); fs.writeFileSync(out,parts.join('')); console.log('fixed:',edits.length);
