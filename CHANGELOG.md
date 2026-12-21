# Changelog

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
