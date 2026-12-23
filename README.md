
> **Notice: KaiOS 2.5 support is postponed.** Development continues on **KaiOS 3.0–4.0**. On 512 MB KaiOS 2.5 phones, WA Core runs out of memory while loading its engine and restarts. 2.5 support will resume once that's fixed. The last 2.5 build (1.7.1) stays in `releases/` but isn't supported for now. Details: [issue #1](https://github.com/de205086-afk/WA-Core-source-code/issues/1).

<p align="center">
  <img src="docs/images/logo-160.png" width="120" alt="WA Core logo">
</p>

<h1 align="center">WA Core</h1>

<p align="center">
  <b>WhatsApp on KaiOS keypad phones — no server, no bridge, just the phone.</b><br>
  KaiOS 2.5 · KaiOS 3 · KaiOS 4 &nbsp;·&nbsp; dark desktop-style interface &nbsp;·&nbsp; MIT licensed
</p>

<p align="center">
  <img src="docs/images/banner.png" width="900" alt="WA Core screens: chat list, a chat, status and phone-number sign-in">
</p>

---

WA Core is an unofficial WhatsApp client for KaiOS feature phones (Nokia 6300 4G, 8000 4G, 2780 Flip, JioPhone and friends). It runs a complete WhatsApp engine **on the phone itself**: the open-source [whatsapp-rust](engine/README.md) library, compiled from Rust to **asm.js** so it runs on every KaiOS version, even 2.5, which has no WebAssembly.

It links to your account as a second device, the same way WhatsApp Web does. In WhatsApp's Linked devices list it shows up as **Chrome (Windows)**.

> **Unofficial.** WA Core is not made by, affiliated with or endorsed by WhatsApp or Meta. Use it at your own risk.

## What it can do

| | |
|---|---|
| **Sign in** | Scan a QR code, or **link with your phone number** (an 8-character code you type on your main phone) |
| **Chats** | Text, replies, reactions, forwarding, starring, editing, deleting, pinning, disappearing messages, search |
| **Media** | Photos, videos, voice messages (with a real player), documents, view-once, stickers (shown and animated even on KaiOS 2.5), YouTube previews |
| **Groups** | Groups and communities: create, manage, invite links, browse and join a community's groups |
| **Planning** | Polls with live results, events with RSVP, scheduled messages, reminders, a to-do list |
| **Status** | View contacts' updates, post text, photo and video status |
| **People** | Profile photos, business profiles (hours, address, website), block list |
| **Calls** | Incoming calls ring; decline here, answer on your main phone; full call history |
| **Connection** | KaiOS TCP socket with automatic WebSocket fallback; choose Auto, TCP or WebSocket |
| **Always on** | Stays connected in the background so notifications reach your home screen; restarts itself hidden on 2.5 |
| **Security** | End-to-end encrypted like WhatsApp itself, optional **PIN app lock** (PBKDF2), no server in the middle |

Voice calls with sound are not possible yet. [Here's why](#calls).

## Screens

<p>
  <img src="docs/images/1-chats.png" width="200" alt="Chat list">
  <img src="docs/images/4-chat.png" width="200" alt="A chat">
  <img src="docs/images/2-status.png" width="200" alt="Status">
  <img src="docs/images/3-calls.png" width="200" alt="Calls">
</p>
<p>
  <img src="docs/images/5-options.png" width="200" alt="Options menu">
  <img src="docs/images/6-phone-number-code.png" width="200" alt="Link with phone number">
  <img src="docs/images/7-app-lock.png" width="200" alt="App lock">
</p>

## Install

Download the zip for your phone from the **[releases folder](releases)**:

- **KaiOS 3 / 4:** `WA-Core-x.y.z-KaiOS3-4.zip`. Install it with your usual sideloading tool (for example WebIDE, appbuddy or `gdeploy`).
- **KaiOS 2.5:** `WA-Core-x.y.z-KaiOS2.5-OmniSD.zip`. Install it with **OmniSD**: copy the zip to your SD card and install it from OmniSD.

Then open WA Core. The first start takes the longest while it prepares the engine, and later starts are quick. On a 512 MB phone, close other apps before the first start.

## Using it

Everything runs on three keys: **left soft key**, **OK** and **right soft key (Options)**. The bottom of the screen always says what they do right now. Press **Left / Right** on the main screen to switch between Chats, Status and Calls.

The full guide to every key and menu is in **[docs/CONTROLS.md](docs/CONTROLS.md)**.

## How it works

```
Rust (whatsapp-rust + kaios-core) ──cargo──▶ WebAssembly ──wasm-bindgen + wasm-opt──▶ lowered wasm
      ──wasm2asm (with our 64-bit fix)──▶ asm.js ──split10──▶ 10 asm.js pieces + glue ──▶ KaiOS app
```

- **asm.js on every KaiOS version.** Gecko compiles asm.js ahead of time and caches the result, so later starts load in a few seconds.
- **10 pieces that work as one engine.** The engine is split along its call graph and loaded one piece at a time, so the phone never compiles it all at once. That cut the first-start memory peak from about +470 MB to about +137 MB (measured in Firefox 48, the engine KaiOS 2.5 uses).
- **Converter fixes that made it work.** The original wasm2asm tool lost the top half of 64-bit values returned by calls, which broke WhatsApp's encryption tag. It also turned every memory access into a JavaScript call, which froze KaiOS 2.5 phones for minutes. Both fixes are in [`tools/wasm2asm-fixes.patch`](tools/wasm2asm-fixes.patch). The engine now has a fixed 48 MB memory with direct access, and runs 17–20× faster.

## Build it yourself

Everything you need is in this repo. The short version:

```sh
export WAC=$PWD && npm install
(cd tools/wasm2asm-rs-master && cargo build --release)
cd engine/kaios-core && CARGO_PROFILE_RELEASE_STRIP=false RUSTFLAGS='--cfg getrandom_backend="wasm_js"' \
  cargo build --release --target wasm32-unknown-unknown --target-dir $WAC/target && cd $WAC
tools/conv.sh && tools/mkapp.sh && python3 tools/mkappjs.py && tools/pack.sh   # zips land in dist/
```

The tools to download, their exact versions and what each step does are in **[BUILD.md](BUILD.md)**.

## Repository layout

| Path | What's there |
|---|---|
| [`engine/`](engine) | The Rust engine: whatsapp-rust, plus [`kaios-core`](engine/kaios-core), WA Core's own engine crate |
| [`tools/`](tools) | Build steps, the asm.js splitter and loader, the patched wasm2asm converter |
| [`glue/`](glue) | The JavaScript glue between the engine and the app |
| [`app/`](app) | The KaiOS app: interface, styles, manifests for 2.5 and 3/4, icons |
| [`docs/`](docs) | Controls guide, screenshots, logo |
| [`releases/`](releases) | Ready-to-install zips for KaiOS 2.5 and 3/4 |
| [`CHANGELOG.md`](CHANGELOG.md) | What changed in each version |

## Calls

Calls ring, can be declined, and land in your call history. Talking needs WhatsApp's encrypted call relay, which runs over UDP with DTLS. KaiOS 3/4 apps have no UDP sockets, and the WebRTC route needs a relay fingerprint that isn't public. KaiOS 2.5 has UDP, but the DTLS stack doesn't run in this kind of engine yet. It's the most wanted feature, and contributions are welcome.

## Credits

- [whatsapp-rust](engine/README.md), the Rust WhatsApp library at the heart of the engine (MIT)
- Binaryen, wasm-bindgen and wasm2asm-rs for the WebAssembly → asm.js toolchain
- The KaiOS community at r/KaiOS and BananaHackers

## License

[MIT](LICENSE). Third-party code under `engine/` keeps its own license.
