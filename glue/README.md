# glue/ — engine ↔ app

`whatsapp_rust.1.0.base.js` is the WA Core 1.0 glue: the KaiOS host (sockets, storage, notifications) and the
local server the app talks to. `tools/mkapp.sh` swaps in the new engine bindings and `tools/patchglue.py`
adds the newer commands (pinning, votes, events, communities, avatars, phone-number pairing...).
