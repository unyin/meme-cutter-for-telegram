# Handoff: sticker editor planning (wayfinder)

Last session: 2026-12-19. Stopped by the user at a clean point. Nothing is half-done.

## Where things are

- **Goal**: a signed-off `.scratch/sticker-editor/spec.md` for a Tauri 2 desktop app that turns one meme at a time into a Telegram Sticker or Pack Icon. Wayfinder is in planning mode: decide, don't build.
- **Map**: Trekker epic `MAP-1` (`trekker epic show MAP-1`). Tickets are its tasks `TKT-1` to `TKT-12`. How Trekker maps to wayfinder: `docs/agents/issue-tracker.md`.
- **Board**: `trekker serve` from the repo root, then http://127.0.0.1:3000/ (it was stopped at the end of the session).
- **Repo**: https://github.com/unyin/meme-cutter-for-telegram (public, MIT, Actions workflow permissions set to read/write). Everything is committed and pushed.

## Resolved (7 of 12)

TKT-1 product shape, TKT-2 Konva chosen, TKT-3 Rust image libraries, TKT-4 Swift sidecar helper, TKT-5 $0 publishing, TKT-7 live bot test. Each resolved ticket's answer is its "Answer:" comment; later user decisions are extra comments (notably TKT-1's update: no forced transparency channel, Stickers capped at 512,000 bytes).

## Open, in suggested order

1. **TKT-6 Assemble the meme test set** (needs the user to pick 10–15 memes into `.scratch/sticker-editor/test-set/`). It unblocks TKT-8.
2. **TKT-9 Editor screen layout** (prototype, HITL).
3. **TKT-10 Import edge cases** and **TKT-11 Processing architecture** (grilling, HITL). TKT-11 also picks React vs Svelte and libwebp vs image-webp.
4. **TKT-8 Test Apple Vision and Super Resolution** (AFK once TKT-6 is done).
5. **TKT-12 Write the spec** (last).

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
