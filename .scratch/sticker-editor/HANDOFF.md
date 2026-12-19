# Handoff: sticker editor planning (wayfinder)

Last session: 2026-12-20. Stopped by the user at a clean point. Nothing is half-done.

## Where things are

- **Goal**: a signed-off `.scratch/sticker-editor/spec.md` for a Tauri 2 desktop app that turns one meme at a time into a Telegram Sticker or Pack Icon. Wayfinder is in planning mode: decide, don't build.
- **Map**: Trekker epic `MAP-1` (`trekker epic show MAP-1`). Tickets are its tasks `TKT-1` to `TKT-12`. How Trekker maps to wayfinder: `docs/agents/issue-tracker.md`.
- **Board**: `trekker serve` from the repo root, then http://127.0.0.1:3000/ (it was stopped at the end of the session).
- **Repo**: https://github.com/unyin/meme-cutter-for-telegram (public, MIT, Actions workflow permissions set to read/write). Everything is committed and pushed.

## Resolved (9 of 12)

TKT-1 product shape, TKT-2 Konva chosen, TKT-3 Rust image libraries, TKT-4 Swift sidecar helper, TKT-5 $0 publishing, TKT-6 meme test set, TKT-7 live bot test, TKT-9 editor screen layout (prototype on branch `prototype/tkt-9-editor`). Each resolved ticket's answer is its "Answer:" comment; later user decisions are extra comments (notably TKT-1's update: no forced transparency channel, Stickers capped at 512,000 bytes).

## Open, in suggested order

1. **TKT-10 Import edge cases** (grilling, HITL).
2. **TKT-11 Processing architecture** (grilling, HITL). React is already chosen (user decision); still open: libwebp vs image-webp, and how Canvas state becomes exported pixels.
3. **TKT-8 Test Apple Vision and Super Resolution** (AFK; the test set in `test-set/` is ready).
4. **TKT-12 Write the spec** (last). It must include the zoom/pan requirement logged on TKT-9.

Rule from wayfinder: resolve one ticket per session (research tickets excepted).

## Standing rules to remember

- Existing libraries first. Bespoke code only for glue, named and justified in the spec.
- GPL/AGPL allowed, but every library goes in `LIBRARIES.md`, and the repo license switches if one is chosen.
- The user pays nothing: no paid signing, notarization or services.
- Vocabulary is in `GLOSSARY.md`; ideas for later go in the spec's V2 Parking Lot.

## Files worth knowing

- `GLOSSARY.md`, `LIBRARIES.md`, `docs/agents/issue-tracker.md`
- `.scratch/sticker-editor/research/` (cited research notes for TKT-2/3/4/5)
- `.scratch/sticker-editor/bot-test/` (the files used for TKT-7)
