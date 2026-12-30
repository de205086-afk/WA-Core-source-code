NEW IN 1.7.4 - MUTE FIX
- Muting a group failed with "invalid app-state request: no app state sync key available". Chat settings
  (mute, pin, archive, read/unread) sync through keys your main phone shares with linked devices, and a
  newly linked phone may not have them yet. WA Core now keeps the setting on this phone and says so,
  instead of failing. Muted chats stay silent either way.
- The WebSocket fallback really uses WebSocket now. On KaiOS 2.5 it was quietly using the TCP socket again.

NEW IN 1.7.3 - FASTER, LIGHTER TCP SOCKET
- The KaiOS TCP socket connection no longer copies everything it has received each time a new piece arrives.
  Receiving one 2 MB message (your chat history comes in messages like this right after linking) used
  20-33 MB of extra memory before; now it uses about 2 MB, and it is about 50 times faster.
- Big or broken messages from the network can no longer use up the phone's memory (anything over 64 MB is refused).
- When WhatsApp closes the connection, the log now says why (its close code).

NEW IN 1.7.2 - QR FIX
- WA Core connected through "WhatsApp port 5222" and then waited forever for a QR code. WhatsApp answers on
  that port but doesn't give linked devices a session there. Port 5222 is no longer tried, and if your phone
  had saved it as "the way that works", that is cleared.
- A connection now only counts as working once WhatsApp sends a QR code or logs you in. If neither happens,
  WA Core moves to the next way by itself.

NEW IN 1.7.1 - SHARPER QR CODE
- Every square of the QR code is now the same whole number of pixels, with the leftover space in the white
  border. Before, squares came out a mix of 3 and 4 pixels on a 240-pixel screen, which cameras struggle with.
  In tests with a real QR reader, small and blurry codes now read where they used to fail.

NEW IN 1.7.0 - KAIOS 2.5 BASICS-ONLY ENGINE
- To fit phones like the Alcatel 3088X, the KaiOS 2.5 version now only has the basics:
  chats, groups, text, photos, videos, voice notes, documents, replies, reactions, forwarding, delete,
  read receipts, locations, profile pictures, blocking, pairing by QR or phone number.
- Removed from KaiOS 2.5: polls, events, stickers (they show as "Sticker"), posting status, communities,
  business profiles, pinning, starring, editing, contact cards, disappearing-message timers and changing
  your profile photo. Their menu items are hidden. KaiOS 3/4 keeps everything.
- Engine files: 14.1 MB (1.6.8: 15.3 MB, full engine: 17.8 MB).

NEW IN 1.6.9 - NO MORE RESTART LOOP
- When KaiOS closed WA Core for running out of memory, its every-minute background alarm started it again
  hidden, it loaded the engine again, and got closed again - over and over. Now:
  - a hidden start after a start that ran out of memory waits until you open WA Core before loading the engine;
  - after two such starts in a row, background checks pause until WA Core starts properly again.
- Tested in the official KaiOS 2.5 simulator (KaiOS RT).

NEW IN 1.6.8 - SLIM ENGINE FOR KAIOS 2.5
- The KaiOS 2.5 version now has a slimmed-down engine: WhatsApp's business, payment, bot/AI, template,
  button/list and ad message types are removed (they show as "unsupported" if anyone sends them), and
  the engine is split with less duplicated code. The engine files are 16% smaller (15.2 MB instead of 17.8 MB),
  which is what has to fit in memory while WA Core starts.
- Chats, groups, media, voice notes, stickers, polls, events, locations and replies are unchanged.
- KaiOS 3/4 keeps the full engine.

NEW IN 1.6.7 - KAIOS 2.5 LOW-MEMORY ENGINE
- On phones like the Alcatel 3088X, KaiOS closed WA Core right as the last engine piece loaded (out of memory),
  so it kept restarting. The KaiOS 2.5 version now uses a lighter engine with 32 MB of working memory instead
  of 48 MB, so it fits. (KaiOS 3/4 keeps the 48 MB engine.)
- Fixed "ReferenceError: W is not defined" at every start.
- Tip for the first start: close other apps and stay in WA Core until it finishes loading.

NEW IN 1.6.6 - START-UP FIX FOR KAIOS 2.5
- Fixed "Engine failed to start: blob:app://... failed to load". After two starts that ran out of memory,
  WA Core switched itself to its lighter mode - but KaiOS 2.5 never allows that mode, so it got stuck.
  Now it detects this, switches asm.js back on by itself and starts normally. On KaiOS 2.5 the lighter
  mode is no longer offered.

NEW IN 1.6.5 - LOCATION
- Received locations can be opened: select the message > Options > "Open in maps",
  "Open in OpenStreetMap" or "Copy coordinates".
- Finding your location works better on KaiOS: a quick Wi-Fi/cell position and real GPS are tried at the
  same time, a cold GPS gets up to 2 minutes (with a seconds counter), and if it fails you're told exactly
  why (location not allowed, Location switched off, or GPS too slow).
- Leaving a group showed an "invalid state" error on KaiOS 2.5 - that was the storage bug fixed in 1.6.3.

NEW IN 1.6.4 - FORWARDING AND EVENTS
- Forwarding and replying to events (Going / Maybe / Not going) failed on KaiOS 2.5 because of the storage
  bug fixed in 1.6.3 - replies that quote a message used it too. All of these work again.
- Forwarding a text message that was never saved on the phone now forwards its text instead of failing.
- If an event can't be sent you now see why ("Event not sent: ...") and the bubble says "not sent"
  instead of spinning forever.

NEW IN 1.6.3 - KAIOS 2.5 FIXES
- Fixed "A request was placed against a transaction which is not active" and "An attempt was made to use
  an object that is no longer usable". Saving and reading chats failed every time on KaiOS 2.5, worst in groups.
- That same bug stopped stickers and voice messages from opening and poll votes from showing - fixed with it.
- Stickers now open full-screen on KaiOS 2.5 too (drawn by WA Core, animated ones move).
- Voice messages are much louder: they play on the media volume, at full volume, boosted about 4x
  with a limiter so they don't crackle.

NEW IN 1.6.2 - MORE WAYS TO CONNECT
- Proxy: if your school, work or carrier makes you use a proxy, type it in Options > Connection > Proxy
  (like proxy.example.com:8080). WA Core can also read the phone's own proxy setting where KaiOS allows it.
- WhatsApp port 5222: one more try on WhatsApp's own app port when everything else fails.
  (It refused web connections in testing, so it's a last resort.)
- Push wake-up: Options > Connection > Push wake-up. Your relay (tools/relay.js on GitHub) keeps listening
  for 10 minutes after your phone loses its connection; if WhatsApp sends anything, it pushes a wake-up
  and WA Core reconnects. If WA Core is closed you get a quiet "something new arrived" note instead -
  it never pops open over what you're doing.
- A way now only counts as working once WhatsApp actually answers, not just when the socket opens.

NEW IN 1.6.1 - CONNECTION FALLBACKS
- WA Core now tries every way it knows to reach WhatsApp, one after another:
  KaiOS TCP socket (2.5), KaiOS TCP socket (3/4), WebSocket, then your own relay if you set one.
- The way that worked last time is tried first next time.
- A way that's silent for 12 seconds is dropped and the next one is tried.
- If every way fails, it checks your internet (offline / blocked / slow / fine),
  tells you on screen, and tries again after 5 s, 15 s, 30 s, 1 min, 2 min, then every 5 min.
- When your phone gets signal back, it tries again straight away.
- Options > Connection: pick Auto, TCP only, WebSocket only, set a relay (wss:// address),
  use the relay only, see the last status, or restart and reconnect now.

WA Core 1.6 - full WhatsApp for KaiOS phones. No server. Unofficial; not made by or connected to WhatsApp or Meta.

WHAT IT IS
----------
A new, size-first WhatsApp engine (whatsapp-rust + a new KaiOS layer) that runs as asm.js on every KaiOS version.
It links as "Chrome (Windows)" in WhatsApp's Linked Devices. Everything except voice and video calls.

FEATURES
--------
Chats: reply, react, edit, delete, forward, star, pin for everyone (24 h / 7 days / 30 days), copy, mentions,
  disappearing messages per chat and a default timer, pin / mute / archive / mark unread / clear / delete chats.
Media: photos, videos, voice messages, music, documents, stickers (.webp), view-once photos, previews in chat.
Groups: create, rename, description, add / remove people, admins, invite links, join by link, leave.
Communities: create a community, add groups to it.
Polls: create (single or multiple choice) and vote.
Status: view your contacts' updates; post text, photo or video status.
Also: location and contact cards, contact info and profile photos, block list, your own name / about / photo.
Not included: voice and video calls (incoming calls are declined).

NEW IN 1.6 - rebuilt engine for KaiOS 2.5
-----------------------------------------
Why the QR code never came on 2.5: the engine connected, then froze the app for minutes while doing the
  encryption work, and the app's own heartbeat then restarted everything - over and over.
Engine rebuilt: it now reads and writes its memory directly instead of calling a helper for every byte.
  The same encryption work runs 17-20 times faster in Firefox 48 (the KaiOS 2.5 engine). The engine has a
  fixed 48 MB memory, so nothing has to grow while it runs.
Heartbeat fixed: a busy engine is waited for, never restarted.
Connection fallbacks: WA Core tries the TCP socket first, then a WebSocket if TCP fails or gives no answer
  in 20 seconds, and remembers which way worked. Options > Connection: Auto / TCP socket / WebSocket.
  The debug log shows each attempt ("connecting by TCP socket (way 1 of 2)", "connected to WhatsApp by ...").
Memory (Firefox 48 on a desktop, above the browser): first start about +137 MB (was +165 MB), later starts
  about +114 MB (was +68 MB - the fixed 48 MB memory is the difference).

NEW IN 1.5.4 - voice messages
-----------------------------
Recording: mono, speech quality (24 kbit/s), saved in the format the phone really records (it used to always
  claim Ogg), at least 1 second (shorter ones are not sent), up to 15 minutes. The top line shows the time and
  "OK sends, Back deletes". If the phone can only record something other than Ogg Opus, WA Core warns you.
Playing: a real player - elapsed and total time, a progress bar, Left/Right skip 5 seconds, 3 changes the
  speed (1x, 1.5x, 2x). If the phone can't play a file it says so instead of staying silent.
The debug log notes each recording (length, format, size) and any recorder or microphone error.

NEW IN 1.5
----------
Sign in with your phone number: on the QR screen press 0, type your number with country code, and WA Core
  shows an 8-character code. On your main phone: WhatsApp > Settings > Linked devices > Link a device >
  "Link with phone number instead", then type the code. No camera or scanning needed.
KaiOS 2.5 start-up safety net: WA Core saves how far each start got. If a start dies while compiling the
  engine (the phone ran out of memory) twice in a row, it switches to the lighter plain-JavaScript mode by
  itself and says so. The loading line shows the seconds, and errors from background requests can no longer
  cover the QR screen.
New look: desktop-style and dark only - a left rail (Chats, Status, Calls, Settings), rounded chat cards,
  rounded bubbles, menus and toasts. Left / Right still switch Chats / Status / Calls.
Always on: no Notifications settings any more. WA Core stays connected while hidden (notifications arrive
  straight away). KaiOS 2.5: after you close it, the alarm restarts it within a minute - invisibly, in the
  background (it does not appear on screen or interrupt other apps) - and it then stays connected, hidden.
  Back on the chat list no longer closes WA Core: it keeps running hidden when you press Home or switch
  apps, on every KaiOS version. To really close it: Options > Quit WA Core. (KaiOS 3/4 cannot restart a
  closed app without showing it, so there it never restarts itself - it just never turns off.)
App lock: Options > App lock - a 4-12 digit PIN, asked when WA Core opens and after a minute away.
  The PIN is stored only as a PBKDF2 hash.

NEW IN 1.4 - the new look
-------------------------
Tabs: CHATS / STATUS / CALLS across the top of the chat list - press Left / Right to switch.
  Chats shows how many chats have unread messages; Status has a dot when there are new updates.
Status tab: "My status" to post text, a photo or a video; updates from contacts below. Text updates open
  full screen in their colour with a progress bar (any key closes). People with a new status get a green
  ring around their photo in the chat list.
Calls tab: your call history - Enter opens the chat, Left soft key clears the list.
Chats: an end-to-end encryption note at the top, and a faint doodle wallpaper behind the messages.
Light theme: Chats > Options > Theme (Dark / Light). Light uses WhatsApp-style green bars, white bubbles
  and a beige wallpaper.

NEW IN 1.3
----------
Places: Options > Send location / place - your GPS position with an optional place name and address.
YouTube: links show a preview picture in the chat; Message menu > Open YouTube video.
Business profiles: Contact info > Business profile (description, category, address, email, website, hours).
Community groups: Group info > Community groups (or "Other groups in this community") lists them;
  open the ones you are in, join the others.
Calls: incoming calls ring as before (answer on your main phone, decline here). Every call is now kept:
  a line in the chat and Chats > Options > Calls, with "Message" and a quick "can't talk now" reply.
  WA Core also checks whether the phone has the built-in call service that shipped with WhatsApp on some
  KaiOS phones (see the debug log line "[calls]"). Answering calls with sound on this phone is not
  possible yet.

NEW IN 1.2
----------
Stickers: received stickers show in the chat on every KaiOS version, animated ones play (KaiOS 2.5 cannot show
  WebP, so the engine decodes them into small frames). Options > Send sticker opens your recent stickers
  (stickers you receive are kept, up to 30); "From files..." picks a .webp file. Message menu > Save sticker.
Polls: results under each poll (votes per option, who voted, a tick on your choice). Message menu > Poll results.
Events: Options > Create event (name, time, description, place). Event cards show going / maybe counts;
  Message menu > Event: reply / remind to answer Going / Maybe / Not going or set a reminder before it starts.
Scheduled messages: Options > Schedule message (in 30 min, 1 h, 3 h, tonight, tomorrow, or a date and time).
  The phone wakes WA Core to send it; Options > Scheduled for this chat to send now, change or cancel.
Reminders and to-dos: Message menu > Remind me about this / Add to to-do list.
  Chats > Options > Planner lists scheduled messages, reminders and your to-do list.
Profile photos: shown in the chat list and chat header (small previews, cached for 3 days).
  Chats > Options > Profile photos: on/off. Turned off automatically when memory is very low.
Fixed: pin, poll voting, disappearing messages, communities, video status, view-once and sending stickers
  were in the menus in 1.0/1.1 but were never connected to the engine. They are now.

MEMORY
------
The engine is asm.js, split into 10 pieces (lib/p0.js ... lib/p9.js) plus glue (lib/core.js) that joins them into one
engine. The pieces are loaded one at a time, so the phone never compiles the whole engine at once.
First launch after installing: each piece is compiled once (slower; the screen shows "Loading the WhatsApp engine
(1 of 10)..."). Later launches load the saved machine code from the asm.js cache: quick and light.
Measured in Firefox 48 (the engine KaiOS 2.5 uses), on a desktop, above what the browser itself uses:
  first launch about +165 MB at the peak, later launches about +70 MB.
  (WA Core 1.0 needed about +470 MB on the first launch.) Not yet measured on a real phone.
On 512 MB KaiOS 2.5 phones, close other apps before the first launch.

SETTING: Use asm.js (Options > Use asm.js)
  On (default, recommended): fastest, compiled once and cached.
  Off: the same pieces run as plain JavaScript - no compile step, but 3-5x slower every time and about the same
  memory. Only worth trying if asm.js gives trouble on your phone.
  Close and reopen the app after changing it.

INSTALL
-------
KaiOS 2.5 (needs a jailbroken phone or developer mode, because WA Core uses privileged permissions)
  With OmniSD:
    1. Copy WA-Core-KaiOS2.5-OmniSD.zip, still zipped and not renamed, into a folder named "apps"
       at the top of the phone storage or SD card (for example sdcard/apps/).
    2. Open OmniSD on the phone, pick WA-Core-KaiOS2.5-OmniSD and press Install.
  With WebIDE (or Make KaiOS Install) from a computer:
    Unzip the 2.5 zip, unzip the application.zip inside it, then use Open Packaged App on the folder that
    holds manifest.webapp and press Install and Run.

KaiOS 3.0 / 3.1 / 4.0
    Keep the zip as it is and run, from the folder that holds appscmd:
      ./appscmd install ~/Downloads/WA-Core-KaiOS3-4.zip

WA Core installs next to WA Lite and WA Bridge; it does not replace them. Link it once by scanning the QR code
(WhatsApp on your main phone > Linked devices > Link a device).

NOTIFICATIONS
-------------
Shown while WA Core is open or in the background. On KaiOS 2.5 it can also wake itself every 15 minutes when closed
to check for messages (Options > Notifications > Check when closed). Use Options > Notifications > Send a test
notification to check.
