# Builds app/app.js = app/app.base.js (the 1.0 app, an IIFE) + app/extras.src.js (everything added since),
# with the extras placed inside the same scope so they can wrap the app's functions.
import os
WAC = os.environ.get('WAC') or os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
a = open(WAC + '/app/app.base.js').read().rstrip()
x = open(WAC + '/app/extras.src.js').read().rstrip()
assert a.endswith('})();')
open(WAC + '/app/app.js', 'w').write(a[:-5] + '\n/* ================= WA Core extras ================= */\n' + x + '\n})();\n')
print('app/app.js built')
