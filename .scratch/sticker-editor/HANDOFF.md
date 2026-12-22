# Handoff: Meme Cutter build

Last session: 2026-12-22. The probe (TKT-13) and the app skeleton (TKT-17) are completed. Import (TKT-23) is built, its subtasks are completed and `review-cycle` converged after 4 rounds; the ticket stays in progress until the user has tried the native parts by hand (real drop, Cmd+O picker, Cmd+V, the 'Discard changes?' dialog).

## Start the next session here

1. Run the `session-start` skill: it handles the board, checks these notes against git and Trekker, and briefs the user on the next ticket.
2. `trekker ready`: pick the ticket the user names, else the lowest id. **TKT-29** (Editor) unblocks once TKT-23 is marked completed. Completed 2026-12-21: TKT-13 (8×/16× stay as two Apple passes, divide once after both; spec 6.8) and TKT-17 (Skeleton).
3. `trekker task update TKT-n -s in_progress`, then read the ticket (`trekker task show`, `trekker subtask list`, `trekker comment list`) and the spec sections it names.

## The app (from TKT-17)

- Run: `bun install`, then `bun tauri dev`. Tests: `bun run test` (bun tests in `src/`, then `cargo test`). After changing a Rust type with `#[ts(export)]`: `bun run bindings` (writes `src/bindings/`, committed).
- Rust, import (`src-tauri/src/`): `import.rs` (bytes → upright sRGB frames + notes), `clipboard.rs` (what Cmd+V finds), `suggestion.rs` (the Suggestion for each output), `lib.rs` (commands `open_file`, `clipboard_contents`, `open_clipboard_image`, `render`; the File › Open… menu item).
- Rust, core: `recipe.rs` (the Recipe, ts-rs), `pipeline.rs` (stage order + per-stage cache; Orientation, Crop, Enhance, Remove background are pass-throughs marked with their ticket), `worker.rs` (one worker: `request` is the latest-only slot for renders, `request_kept` is for jobs that must not be dropped, such as imports and later saves; a job that panics answers with an error and the worker carries on, so never set `panic = "abort"`).
- Webview (`src/editor/`): `import.ts` (drop, Open…, paste, 'Discard changes?'), `store.ts` (zustand + zundo, only the Recipe is history; `hasEdits` = the Recipe is not one of the two Suggestions), `pixels.ts` (RGBA reply → canvas), `CanvasView.tsx` (Konva), `Shell.tsx` (toolbar, inspector, Suggestion bar, notice strip).
- `render` names the image id it is for, so a late render can never draw the wrong image. `CanvasView` keeps the old bitmap with the Recipe it was made for until the new pixels arrive.
- Manual still only opens the inspector (same as Adjust). Its reset to the untouched image (100%, centred on 512×512 or 100×100, as in the prototype) is TKT-29.
- **Open question for the user**: a Pack Icon Suggestion for any image over 1000 px needs a Scale under 10% (1080 px → 9.26%), but spec 6.2 sets the range to 10–100%. The Suggestion ignores the lower limit; the Size slider (TKT-31) needs an answer.
- The inspector is hidden only while the Suggestion is shown (store `phase`), with no close control; Revert to Suggestion hides it again (user decisions, spec 5.4). The phase rides in zundo history but only Recipe changes record a step. It lies over the right of the Canvas area; the Canvas is always centred in the part left of it, so nothing moves (checked by pixel-diffing screenshots: 0 changed pixels outside the inspector).
- Checking the running app: `screencapture` may lack Screen Recording permission, and scripted clicks need Accessibility permission, which the user has not given; don't ask for it. In TKT-23 a temporary command-file thread in `lib.rs` worked (emit `tauri://drag-drop`, `eval` JS, WKWebView `takeSnapshot`). Never script key events, focus or the clipboard: the user is often typing in another app.

## Where things are

- **What to build**: `.scratch/sticker-editor/spec.md`, signed off 2026-12-21. It is the only source of detail; tickets point into it by section number. If building shows the spec is wrong, ask the user, then update the spec and note it on the ticket.
- **Build epic**: `MAP-2` "Build: Meme Cutter v1" (`trekker epic show MAP-2`). Seven milestone tickets tagged `build:milestone`, each with subtasks and a "Done when" check:

  | Ticket | Milestone | Waits for |
  |---|---|---|
  | TKT-13 | Probe: chained Enhance passes (completed) | none |
  | TKT-17 | Skeleton: Tauri app, Recipe, worker, RGBA preview (completed) | none |
  | TKT-23 | Import (built, waiting for the user's hand check) | TKT-17 |
  | TKT-29 | Editor | TKT-23 |
  | TKT-36 | Save | TKT-29 |
  | TKT-41 | macOS tools | TKT-29, TKT-13 |
  | TKT-47 | Release | TKT-36, TKT-41 |

  Subtasks share the TKT number sequence, which is why the milestone numbers jump.
- **Planning history**: epic `MAP-1` (completed), tickets TKT-1 to TKT-12. Every decision is already in the spec; read a ticket's comments only to learn *why* something was decided.
- **Repo**: https://github.com/unyin/meme-cutter-for-telegram (public, MIT). The TKT-9 prototype is on the throwaway branch `prototype/tkt-9-editor`: reference only, never merge, don't build on its code.

## How to work a milestone

- Claim it, work its subtasks in order, and mark each subtask completed as it's done so the board shows progress.
- Add a checkpoint comment (`-a agent`) before any context reset: done, next, files touched.
- When the user decides something, save it as a `-a user` comment straight away.
- Before marking a milestone completed: check its "Done when", add a summary comment, update `LIBRARIES.md` for any library added or changed (with version), and update this file. Commit; push only when the user says so (typing `/session-end` counts).

## Before the user tests by hand

- Always run `review-cycle` until it converges first, then hand over a short manual checklist (user rule, 2026-12-22). Models the user set: reviewers Opus at medium effort, fixes Sonnet at high effort.
- Don't edit code while the user has the app open: live reload resets their session.

## How the user likes decisions asked

The global `decision-round` skill (in `~/.claude/skills/`, not in this repo) holds the format and the check against earlier decisions. Specific to this project:

- For visual choices, show the results (e.g. on Telegram dark and light backgrounds) before asking. Serve local image pages with `python3 -m http.server`, because Brave won't load images from a file:// page in ~/Documents.
- Before a "confirmed", have a table ready of what is a library and what is bespoke (with line counts).

## Standing rules

- Existing libraries first. Bespoke code only for the pieces in spec section 16; anything new gets named and justified (ticket comment) and goes in `LIBRARIES.md`.
- GPL/AGPL allowed, but the repo licence would switch; currently everything is permissive and the repo is MIT.
- The user pays nothing: no paid signing, notarisation or services.
- Vocabulary in `GLOSSARY.md`; ideas for later go in the spec's V2 Parking Lot (section 19).
- The user's global rules (`~/.claude/CLAUDE.md`): to-dos go first or last in a message, input requests come as checklists, and UI work must not flicker or jump.

## Trekker gotchas

- Task statuses are `todo`, `in_progress`, `completed`, `wont_fix`, `archived` (not `done`).
- Comments: `trekker comment add TKT-n -a user|agent -c "..."`. Subtasks: `trekker subtask list|update`.
- Epic text: `trekker epic update MAP-2 -d "..."` replaces the whole description, so dump it, edit it, then write it back.
- The epic prefix is `MAP` for every epic (project config), so build epics are MAP-n too.

## Files worth knowing

- `.scratch/sticker-editor/spec.md` (the build spec), `GLOSSARY.md`, `LIBRARIES.md`, `docs/agents/issue-tracker.md`.
- `.scratch/sticker-editor/research/`: cited notes behind the decisions; `tkt-8-probe/` is the Swift probe (TKT-13 added its `chain` command; outputs and viewer in `test-set/tkt13-output/`, gitignored); `tkt-11-facts.md` has the encoder benchmarks.
- `.scratch/sticker-editor/test-set/`: 4 real memes plus 14 derived edge cases (images gitignored, local to this Mac). `README.md` maps each file to its case; `make_test_set.py` rebuilds `derived/`.
- `.scratch/sticker-editor/bot-test/`: the files from the live @stickers test (TKT-7).
- Prototype: `git switch prototype/tkt-9-editor`, then `cd .scratch/sticker-editor/prototype-editor && bun install && bun dev`, open http://localhost:5199/?variant=A.
