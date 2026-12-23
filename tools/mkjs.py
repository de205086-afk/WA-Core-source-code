b=open('app.base.js').read().rstrip(); assert b.endswith('})();'); b=b[:-5]
x=open('tools/extras.src.js').read().rstrip(); assert x.endswith('})();'); x=x[:-5]   # extras has its own (function(){ var W = window ... })();
hook=[l for l in open('app/app.js').read().split('\n') if l.startswith('W.__wac = {')][0]
open('app/app.js','w').write(b+'\n'+x+'\n'+hook+'\n})();\n})();\n')
