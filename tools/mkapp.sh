#!/bin/bash
set -e
cd /root/b
DUPMAX=${DUPMAX:-300} node --max-old-space-size=6000 tools/split10.js ${OUTF:-outf}/core.fixed.js ${OUTF:-outf}/p10 10
OUTF=${OUTF:-outf} python3 tools/mkbg.py
/tmp/esb/node_modules/.bin/esbuild /tmp/bg.js --target=es2016 --minify --outfile=/tmp/bg.min.js --log-level=warning
python3 - <<'P'
s=open('/root/b/wc10/lib/whatsapp_rust.js').read(); m=open('/tmp/bg.min.js').read().strip()
a=s.find('var wasm_bindgen=');e='}({__proto__:null});';b=s.find(e,a)+len(e); assert a>0 and b>a
old_F=s[s.find('function F(){return W||'):s.find('.then(P),W)}')+len('.then(P),W)}')]
s=s[:a]+m+('' if m.endswith(';') else ';')+s[b:]
assert s.count(old_F)==1; s=s.replace(old_F,'function F(){return W||(W=s.__kaiLoad(K()).then(function(){wasm_bindgen.initFromAsm(s.__kaiAsm),s.__kaiAsm=null}).then(P),W)}')
open('/root/b/app/lib/whatsapp_rust.js','w').write(open('/root/b/tools/kaiload.js').read().rstrip('\n')+'\n'+s)
P
rm -f app/lib/p*.js app/lib/core.js; cp ${OUTF:-outf}/p10/p*.js app/lib/
/tmp/esb/node_modules/.bin/esbuild ${OUTF:-outf}/p10/core.js --minify --target=es2016 --outfile=app/lib/core.js --log-level=warning
python3 tools/patchglue.py app/lib/whatsapp_rust.js
node -e "new Function(require('fs').readFileSync('/root/b/app/lib/whatsapp_rust.js','utf8'))"
ls -l app/lib | awk '{s+=$5} END {print "lib total", s}'
