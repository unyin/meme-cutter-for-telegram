# Handoff: sticker editor planning (wayfinder)

Last session: 2026-12-20 (TKT-8 resolved and committed, not pushed). Stopped at a clean point. Nothing is half-done.

## Status: planning finished (2026-12-21)

- **TKT-12 resolved; all 12 tickets done; epic MAP-1 marked completed.** `.scratch/sticker-editor/spec.md` is signed off and is the single document to build from.
- **Building is tracked in epic MAP-2** (`trekker epic show MAP-2`): seven milestone tickets with subtasks and dependencies, tagged `build:milestone`. `trekker ready` shows what's next (TKT-13 Probe and TKT-17 Skeleton are unblocked). Each ticket lists the spec sections to read.
- Not pushed yet unless the user said so.

## Where things are

- **Goal**: a signed-off `.scratch/sticker-editor/spec.md` for a Tauri 2 desktop app that turns one meme at a time into a Telegram Sticker or Pack Icon. Wayfinder is in planning mode: decide, don't build.
- **Map**: Trekker epic `MAP-1` (`trekker epic show MAP-1`). Tickets are its tasks `TKT-1` to `TKT-12`. How Trekker maps to wayfinder: `docs/agents/issue-tracker.md`.
- **Board**: `trekker serve` from the repo root, then http://127.0.0.1:3000/ (left running at the end of the last session; it stops when that terminal closes).
- **Repo**: https://github.com/unyin/meme-cutter-for-telegram (public, MIT). `main` holds decisions only. The TKT-9 prototype is on the throwaway branch `prototype/tkt-9-editor`, which is pushed and must never be merged.

## Resolved (11 of 12)

TKT-1 product shape, TKT-2 Konva, TKT-3 Rust image libraries, TKT-4 Swift sidecar helper, TKT-5 $0 publishing, TKT-6 meme test set, TKT-7 live bot test, TKT-9 editor screen layout, TKT-10 import edge cases, TKT-11 processing architecture, TKT-8 Apple tools test. Each resolved ticket's answer is its "Answer:" comment. Later user decisions are extra comments, so read all comments, not only the answer.

Decisions from TKT-8 (2026-12-20) that change earlier tickets:
- **Enhance stays on Apple Super Resolution**; Real-ESRGAN is dropped (TKT-1). **Enhance is only offered when the content is drawn larger than its own pixels** (Scale over 100%), so its input is at most 512 px and re-runs take about 0.1–0.3 s; the TKT-11 stage order stays.
- **Transparency in Enhance:** upscale colour over black, upscale alpha with Lanczos, divide colour by alpha, put alpha back (option B, ~5 lines). A blank-output check ('Enhance failed') covers an Apple bug with thin inputs over 1024 px; no padding, no dialog.
- **Remove background keeps caption text** by default: Vision text-line boxes added to the subject mask. 'Keep text' checkbox, checked by default; toggling re-runs nothing and is not an undo step; each Remove background step records the value it used (Recipe field). Notices: 'No subject found', 'Preparing text recognition (first time only)' (first-ever run took 30 s).
- **No subject picker in v1**; it is in the V2 Parking Lot. `GLOSSARY.md` gains Remove background / Keep text.
- **Model download still untested** (model already installed, under SIP: MobileAsset com.apple.videoeffect.ISR, 66 MB). Results: `.scratch/sticker-editor/research/tkt-8-apple-tools-results.md`; images in `test-set/tkt8-output/` (local, gitignored; view with `python3 -m http.server` from that folder, since Brave won't load the images from a file:// page in Documents).

Decisions from TKT-11 (2026-12-20) that change earlier tickets:
- **WebP is libwebp-sys at method 4**, not image-webp. **PNG is lossless only**: if it doesn't fit, its Save card is disabled ('Too large for Telegram… Save as WebP'). No quantiser; the repo stays MIT (TKT-3, TKT-10 comments).
- **Only Rust resizes; Konva only places pixels**, so preview equals export. The webview owns the **Recipe** (new `GLOSSARY.md` term), Rust owns the pixels. One background worker. Raw RGBA over binary IPC.
- **Mac tools show on every OS**, disabled with a reason where unavailable; the helper contract is documented as the way in for Windows/Linux (TKT-4, TKT-9 comments).
- **Nudges use zundo pause()/resume()**, not a debounced handleSet. **Clipboard: clipboard-rs directly.** CMYK: moxcms with an embedded profile, plus a notice.
- Facts and benchmark numbers: `.scratch/sticker-editor/research/tkt-11-facts.md`. The test set needs a profiled CMYK case (TKT-6 comment).

Decisions from TKT-10 (2026-12-20) that change earlier tickets:
- **Rotate/flip is in v1** (90° turns plus H/V flip; `GLOSSARY.md` Orientation). It applies before everything else, and the Crop box turns with the image. The Parking Lot gains free-angle rotation, HEIC/AVIF and pasting an image link (TKT-1 comment).
- **New libraries**: zustand + zundo (undo/redo), tauri-plugin-dialog (`LIBRARIES.md`).
- **TKT-11 inherits three facts to check** (its comment): a clipboard plugin that reads Finder file references, zundo `limit` with a debounced `handleSet`, and profile-less CMYK.

Decisions from the session before that change earlier tickets:
- **UI framework is React** (user decision, recorded on TKT-11). Svelte is dropped. React and react-konva are in `LIBRARIES.md`.
- **The Crop trial is over** (TKT-1 update). A dedicated Crop tool is back. Canvas plus Placement no longer counts as cropping. `GLOSSARY.md` has the new Crop definition.
- **The 512 side is set with a lock button per side, with no swapping** (TKT-1 update). Locking the other side makes it 512 and leaves the first side's value alone.
- **Shift+Alt snap**: the midpoint of an image edge goes onto the midpoint of the matching Canvas edge (`GLOSSARY.md`, Snap).
- **Content past the Canvas edge**: warn in the save dialog, don't block.

## Open

1. **TKT-12 Write the spec** (last). It must include everything in TKT-8's, TKT-9's, TKT-10's and TKT-11's answers and update comments, plus the zoom/pan requirement: scroll or pinch to zoom, middle mouse or two-finger scroll to pan. A mouse wheel and a trackpad scroll both arrive as wheel events, so telling them apart needs a heuristic or a setting.

Rule from wayfinder: resolve one ticket per session (research tickets excepted).

## How the last session ran (worked well, repeat it)

- Grilling in numbered rounds, each question with a recommended answer, so "yes" accepts it. The user answers per question and sometimes asks "why?" or "how much extra effort?": answer with a concrete example and an hour estimate, then re-ask as A/B/C.
- Save each round's answers as a `-a user` comment on the ticket straight away, so nothing is lost if the session ends mid-ticket.
- Before closing, the user asked which parts are libraries and which are bespoke. Have that table ready (library, or bespoke with a line count) before asking "confirmed".
- The user often asks "explain the other options and their trade-offs" before deciding: give a table of 3–5 options (how it works, gains, costs, line count) and re-ask with letters. Facts come from background sub-agents; the user decides.
- On "confirmed": write the `-a agent` "Answer:" comment, mark the ticket completed, add comments on any earlier tickets it changes, update `GLOSSARY.md`, `LIBRARIES.md`, the epic description's decision list and this file, then commit. Push only when the user says so.

## Trekker gotchas

- Task statuses are `todo`, `in_progress`, `completed`, `wont_fix`, `archived` (not `done`).
- Comments: `trekker comment add TKT-n -a user|agent -c "..."`. Epic text: `trekker epic update MAP-1 -d "..."` (replaces the whole description, so dump it, edit it, then write it back).

## Standing rules to remember

- Existing libraries first. Bespoke code only for glue, named and justified in the spec.
- GPL/AGPL allowed, but every library goes in `LIBRARIES.md`, and the repo license switches if one is chosen.
- The user pays nothing: no paid signing, notarization or services.
- Vocabulary is in `GLOSSARY.md`; ideas for later go in the spec's V2 Parking Lot.
- The user's global rules are in `~/.claude/CLAUDE.md`: to-dos go first or last in a message, input requests come as checklists, and UI work must not flicker or jump.

## Files worth knowing

- `GLOSSARY.md`, `LIBRARIES.md`, `docs/agents/issue-tracker.md`
- `.scratch/sticker-editor/research/`: cited research notes for TKT-2/3/4/5, plus `editor-ui-libraries.md` (why Filerobot was ruled out; shadcn/ui).
- `.scratch/sticker-editor/test-set/`: 4 real memes plus 12 derived edge cases. The images are gitignored and stay on this Mac. `README.md` maps each file to its case, and `make_test_set.py` rebuilds `derived/`.
- `.scratch/sticker-editor/bot-test/`: the files used for TKT-7.
- **Prototype**: `git switch prototype/tkt-9-editor`, then `cd .scratch/sticker-editor/prototype-editor && bun install && bun dev`, and open http://localhost:5199/?variant=A. On `main` only its ignored `node_modules/` folder is left behind.
