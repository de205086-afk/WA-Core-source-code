# Changelog

## 1.7.4
- chat_action: when WhatsApp refuses an app-state mutation ("no app state sync key available" - the main phone
  hasn't shared app-state keys with the new linked device yet), mute/pin/archive/read/unread are applied locally
  with a toast saying so, instead of failing. Other errors still surface.
- Connection ladder: the WebSocket and relay ways also hide window.TCPSocket (KaiOS 2.5 exposes it), so the
  WebSocket fallback no longer silently reuses the TCP socket.

## 1.7.3
- TCP socket: incoming data kept as a chunk list, each WebSocket frame copied out once (was concat on every chunk:
  a 2 MB frame in 16 KB pieces cost 20-33 MB extra; now ~2 MB, ~50x faster). Frames over 64 MB refused;
  server close code logged. Stress-tested with 3,000+ randomly split frames; QR verified over TCP.

## 1.7.2
- Port 5222 removed from the connection ladder (WhatsApp answered there but never gave a linked-device session,
  so the QR never came). A saved "p5222" last-good way is cleared.
- A way is only remembered once WhatsApp sends a QR code or logs in (window.__wacConnGood); otherwise it is
  dropped after 30 s and the next way is tried.

## 1.7.1
- QR image: integer pixels per module, remainder added to the quiet zone (was 3/4-pixel mixed squares at 240 px).
  OpenCV decode of WhatsApp-length codes: 120 px sharp 2/3 -> 3/3; blurred 176 px 1/3 -> 3/3.

## 1.7.0
- KaiOS 2.5 engine is basics-only: removed exports for polls, events, sticker decoding (image-webp dropped),
  status posting, communities, business profiles, pin/star/edit, contact cards, disappearing timers and
  profile-photo changes. asm.js 11.8 MB (1.6.8: 12.8 MB, full: 14.1 MB); pieces+core 14.1 MB.
  Self-test identical to WebAssembly, QR verified. The app hides those menu items when the engine lacks them.

## 1.6.9
- Fixed the KaiOS 2.5 restart loop: OOM kill -> every-minute alarm relaunches hidden -> engine loads -> OOM kill.
  Hidden starts after a failed start wait for the app to be opened; alarms pause after 2 failed starts and resume
  after a good one (window.__wacArm).
- Tested in the official KaiOS RT 2.5 simulator: the engine loads from cache there and adds ~77-90 MB to the process.

## 1.6.8
- KaiOS 2.5 slim engine (tools/engine-lite.patch, build with WAPROTO_LITE=1): drops bot/AI, payment, template,
  button/list, product/order, ad-reply, survey and newsletter-invite message types from the protobuf schema
  (unknown fields are skipped on decode). Code -7%, asm.js -9%; split with DUPMAX=120 -> pieces 13.8 MB vs 16.4 MB.
  Self-test output identical to the WebAssembly build; QR verified. KaiOS 3/4 keeps the full engine.
- Findings (Firefox 48, cached start): loading pieces adds ~50 MB and linking ~30 MB, nearly independent of
  piece count (3-20) and heap size; the phone dies during piece loading, before the heap is set up.
- Loader: piece count configurable (window.__kaiPieces); mkapp.sh takes OUTF and DUPMAX.

## 1.6.7
- KaiOS 2.5: the package now uses the 32 MB-heap engine build (KaiOS 3/4 keeps 48 MB). On a 512 MB Alcatel 3088X,
  KaiOS killed the app every time the 10th asm.js piece loaded (out of memory), causing a restart loop.
  32 MB used about 21 MB less on later starts in Firefox 48; QR verified over the TCP path.
- Fixed "ReferenceError: W is not defined" at start: the test hook was emitted outside the extras scope.
- Build: `OUTF=outf32 ./mkapp.sh` builds the 32 MB variant.

## 1.6.6
- Fixed "Engine failed to start: blob:app://... failed to load" on KaiOS 2.5. The out-of-memory fallback switched to
  plain-JS mode, which loads pieces from blob: URLs; KaiOS 2.5 app security blocks blob scripts, so starts failed forever.
  The loader now falls back to asm.js when a blob script is refused, and never picks plain mode on KaiOS 2.5.

## 1.6.5
- Location messages: Open in maps / OpenStreetMap / Copy coordinates from the message menu.
- Finding your location: fast network fix and GPS in parallel, up to 2 min for a cold GPS, clear reason on failure.
- (Leaving a group's "invalid state" error was the KaiOS 2.5 storage bug fixed in 1.6.3.)

## 1.6.4
- Forwarding, event RSVPs and quoted replies read saved messages, so they were broken on KaiOS 2.5 by the storage bug fixed in 1.6.3.
- Forwarding a text message that isn't saved on the phone sends its text instead of failing.
- A failed event shows "Event not sent: <reason>" and the bubble is marked "not sent" instead of staying pending.

## 1.6.3
- KaiOS 2.5: fixed the phone's message store. It handed an open save across a promise, and Gecko 48 had
  already closed it ("TransactionInactiveError" / "InvalidStateError"). In Firefox 48 the old code failed
  60 of 60 saves; the new code passes 60 of 60. Reads and writes now happen in one step, with a retry and reconnect.
- This also fixes stickers and voice messages not opening, and poll votes not showing (all read saved messages).
- Stickers open full-screen on KaiOS 2.5 (engine-decoded WebP on a canvas, animated).
- Louder voice messages: media volume channel, full volume, ~4x Web Audio gain with a limiter
  (only switched on once the audio engine is running, so it can't go silent).

## 1.6.2
- New way: your network's proxy (typed in Options > Connection > Proxy, or the phone's own setting): HTTP CONNECT, then TLS inside the tunnel.
- New way: WhatsApp's app port 5222 (g/e1/e8.whatsapp.net), raw frames, as a last resort.
- Push wake-up: the phone's push service + tools/relay.js. The relay watches for 10 min after the phone drops and pushes a wake-up if WhatsApp sends anything.
- A way only counts as working once WhatsApp answers the handshake (no more sticking to a socket that opens but stays silent).

## 1.6.1
- Connection fallbacks: tries KaiOS TCP socket (2.5), TCP socket (3/4), WebSocket, then an optional relay you set.
- Remembers the way that worked last; a silent way is dropped after 12 s (relay 15 s).
- When every way fails: checks the internet, shows why on screen, retries after 5 s, 15 s, 30 s, 1 min, 2 min, then every 5 min.
- Retries right away when the phone comes back online.
- New Options > Connection menu (Auto / TCP only / WebSocket only / relay / relay only / status / reconnect).

## 1.6.0
- **KaiOS 2.5 fixed:** the engine now uses direct memory access (fixed 48 MB heap) instead of a JS helper call per memory read/write. Crypto runs 17–20x faster in Firefox 48, so the app no longer freezes for minutes after connecting.
- The heartbeat no longer restarts a busy in-phone engine (that restart loop is why the QR never appeared).
- Connection fallbacks: TCP socket, then WebSocket, remembering what worked; Options > Connection (Auto / TCP / WebSocket).

## 1.5.4
- Voice messages: mono speech-quality recording, the real recorded format, 1-second minimum, 15-minute cap; a proper player with time, progress bar, 5-second skips and 1x / 1.5x / 2x speed; clear errors.

## 1.5.3
- New logo (W bubble) for the app icons and the left rail.

## 1.5.2
- Back on the chat list no longer closes WA Core; Options › Quit WA Core does.

## 1.5.1
- Background wake-ups stay invisible; on KaiOS 2.5 the app stays connected, hidden. No more pop-ups on KaiOS 3/4.

## 1.5
- Sign in with your phone number (8-character code).
- KaiOS 2.5 start-up safety net (automatic lighter mode after failed starts).
- Desktop-style dark interface with a left rail; always-on background; PIN app lock.

## 1.4
- Chats / Status / Calls tabs, full-screen text status, call history, encryption note, wallpaper.

## 1.3
- Send a place, YouTube previews, business profiles, community groups, call log.

## 1.2
- Stickers (shown and animated on every KaiOS version, picker), poll results, events + RSVP, scheduled messages, reminders, to-do list, profile photos.
- Fixed: pin, poll voting, disappearing messages, communities, video status, view-once and sending stickers were never connected to the engine.

## 1.1.1
- **The QR code works**: fixed the asm.js converter losing the top half of 64-bit values, which broke the encryption tag.

## 1.1
- Engine split into 10 asm.js pieces loaded one at a time (first start about +165 MB instead of +470 MB); "Use asm.js" setting.
