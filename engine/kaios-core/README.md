# kaios-core — the WA Core engine crate

Built on [whatsapp-rust](../README.md). Compiled to WebAssembly, then to asm.js for KaiOS.

| File | What's in it |
|---|---|
| `src/lib.rs` | Connect (linked as Chrome on Windows), in-memory store with snapshot save/restore, messages, media, polls, view-once, stickers |
| `src/extra.rs` | Chat actions, groups, profiles, presence, status, block list, location, contacts |
| `src/more.rs` | Pins, poll votes and results, disappearing messages, communities, events and RSVPs, WebP sticker decoder, business profiles, community groups, **phone-number pairing**, crypto self-test |
