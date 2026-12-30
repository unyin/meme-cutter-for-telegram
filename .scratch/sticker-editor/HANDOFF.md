# Handoff: Meme Cutter build

Last session: 2026-12-30: the real-mouse hand test (TKT-53, with TKT-52's Logitech MX check merged in) passed, so every ticket on the board is closed and the build epic MAP-2 is completed. Session before: 2026-12-28. **v0.1.0 is published** (https://github.com/unyin/meme-cutter-for-telegram/releases/tag/v0.1.0, tag `v0.1.0` at `6cdd057`, 9 files, with the spinner); the README links each file directly (`0881169`). See 'Release' below. Then TKT-59 (spinner once a load or tool run lasts 1 s), the user's idea after that test: review-cycle converged in 4 rounds, hand test passed in a slowed scratch copy. The probe (TKT-13) and the app skeleton (TKT-17) are completed. Import (TKT-23) is completed: `review-cycle` converged after 4 rounds and the user's hand test passed. The Editor (TKT-29) is completed: `review-cycle` converged after 4 rounds and the user's hand test passed; the mouse wheel and middle button passed with a real mouse in TKT-53.

The user's own look over the interface is done too: icons and lock symbols (TKT-54), zoom buttons and no Confirm button (TKT-55), one shared fade and no lag (TKT-56). All three went through `review-cycle` (3 rounds) and the user's hand test passed.

Save (TKT-36) is completed: `review-cycle` converged, and the user's hand test passed, with a Sticker and a Pack Icon uploaded to @stickers.

macOS tools (TKT-41) is completed: Remove background, Keep text, Edge and Enhance, each round through `review-cycle` to convergence, and the user's hand test passed (2026-12-23). Known limits, accepted: those of Remove background in spec 6.7; Crop then Reset crop is 1 px off in about 0.2% of random cases, nearly all slivers.

After that, from the user's own use: Remove background finds small subjects by asking for parts of the picture (TKT-58), and small UI fixes (TKT-57: Edge as four joined buttons, remembered while the tool is off; Fit and Fill icons aligned, Fill with its final icon; slider rows clickable over their full height). Both reviewed to convergence and passed by the user on 2026-12-23.

## Start the next session here

1. Run the `session-start` skill: it handles the board, checks these notes against git and Trekker, and briefs the user on the next ticket.
2. Nothing is open: all milestones, TKT-53 and TKT-59 are completed, TKT-52 was merged into TKT-53 (wont_fix), MAP-2 is completed and v0.1.0 is published. Next work comes from the user, for instance from the spec's V2 Parking Lot (section 19); the newest entry there is drag and transform cancel (Escape / right button), parked in TKT-53. Since v0.1.0 only `release.yml` and `README.md` changed outside the notes, so no new release is due. The user asked whether the local prototype branch is still needed (answer: nothing uses it; keeping it recommended) and made no decision: don't delete it unasked. Start nothing without the user's yes.
3. iCloud: on 2026-12-30 an iCloud Drive sync of `~/Documents` touched the metadata of hundreds of repo files and made `bun tauri dev` rebuild over and over; the user fixed it on their side. If dev keeps restarting with no file edits, check `fileproviderd`/`bird` CPU and `find . -cmin -15` first; the installed app in `/Applications` is a fallback for hand tests.

## Release (TKT-47), as it stands

- **Icon (TKT-50), completed** in `fcbebb4`: a white sticker being cut from white paper by a craft knife, seen at a 3/4 angle, in Telegram blue, white and off-white only. Every choice is a user comment on TKT-50 (CMT-197 onwards). The SVG is `src-tauri/icons/app-icon.svg`; its generator is `.scratch/sticker-editor/icon-drafts/sticker-cut.py` (run `ZOOM=1.36 TX=519.2 TIPBACK=200 KSCALE=1.2 python3 -I sticker-cut.py <folder>` and take `depth-dashed.svg`; it reproduces the icon byte for byte). `knife-1` and `knife-2-rejected` in the same folder are discarded drafts: never build on them.
  - To change the icon: show the user the picture first (served with `python3 -m http.server`, large and at 128/64/32/16 px on light and dark), get a yes, then copy the SVG over `src-tauri/icons/app-icon.svg`, run `bunx tauri icon src-tauri/icons/app-icon.svg -o <temporary folder>` and copy over only the files `git ls-files src-tauri/icons` lists.
- **CI (TKT-49), completed**: `.github/workflows/release.yml`, started by hand (`workflow_dispatch`; pushing builds nothing). The first run (https://github.com/unyin/meme-cutter-for-telegram/actions/runs/51585828613, at d2b3032) built all four: Apple silicon, Intel Mac, Windows, Linux. Only Apple silicon has to work (user); whether the others run without the helper is unchecked and accepted.
- **v0.1.0, published 2026-12-28** from run 51642334555 at `6cdd057` (the spinner commit); the git tag `v0.1.0` now exists at that commit. Its release notes are now the workflow's `releaseBody` template (TKT-60): tauri-action fills in `__VERSION__`, and a hidden comment marks where to write what changed, on the draft, before publishing. The user doesn't care about the other systems: downloadable, theoretically working builds are enough (CMT-237). The user's hand test of this build's Apple silicon `.dmg` passed (CMT-235).
- **GitHub runner capacity**: on 2026-12-24 the Intel Mac job (it cross-builds on `macos-26`, an arm64 runner) was never given a runner ("The job was not acquired by Runner of type hosted even after multiple attempts") and was cancelled after 35 minutes, marking the run failed. `gh run rerun <run> --failed` rebuilt only that job (11 minutes) and added its 2 files to the same draft, with no duplicate draft.
- **Next version**: raise `version` in `src-tauri/tauri.conf.json`, run the workflow, write what changed in the draft's notes, publish, then change the version in the README's Install links (they name each file, and file names carry the version). A draft has no git tag, so to rebuild at the same version delete the draft first. Ask the user before deleting, before each push, before starting the workflow and before publishing.
- A background `gh run watch` lost its connection once ("error connecting to api.github.com"); a background loop of `gh run view --json status` every 2 minutes worked.
- To build locally as GitHub does: `CI=true bunx tauri build --target aarch64-apple-darwin` (about 2 minutes, even from an empty `target`; `CI=true` keeps the disk image step from opening Finder windows).
- Rendering SVG on this Mac: there is no rsvg, resvg, ImageMagick or cairosvg. `qlmanage -t -s <px> -o <dir> file.svg` works (Quick Look; it crops a non-square SVG to a square), and so does `sips -s format png icon.icns --out x.png` to look at a bundled icon. `tauri icon` renders with its own resvg, which matched Quick Look.

## The app (from TKT-17)

- Run: `bun install`, then `bun tauri dev`. Tests: `bun run test` (bun tests in `src/`, then `cargo test`). After changing a Rust type with `#[ts(export)]`: `bun run bindings` (writes `src/bindings/`, committed).
- Rust, import (`src-tauri/src/`): `import.rs` (bytes → upright sRGB frames + notes), `clipboard.rs` (what Cmd+V finds), `suggestion.rs` (the Suggestion for each output), `lib.rs` (commands `open_file`, `clipboard_contents`, `open_clipboard_image`, `render`, `encode_file`, `save_folder`, `save_file`, `show_saved_file`, `settings`, `tools`, `run_tools`, `download_enhance_model`). An import tries out the Suggestion's Enhance (`enhanceFailed` when it fails) and puts its new `Pipeline` in place as its last step.
- Rust, save: `encode.rs` (pixels → WebP or PNG under the cap; the Telegram rule tests are here), `save.rs` (holds the open dialog's two encoded files, so the bytes written are the ones whose size is shown; writes them, never over the Source Image, and replaces another file by renaming a finished one over it). `encode_file` takes the pixels from the worker and encodes on a thread of its own.
- Rust, core: `recipe.rs` (the Recipe, ts-rs), `pipeline.rs` (stage order + per-stage cache; Enhance and Remove background call the helper, and without a subject Remove background passes the image on, with Edge and the second Trim off; `run_tools` runs up to Edge and answers `ToolsAnswer`; `compose` is the export, which Save encodes), `worker.rs` (one worker: `request` is the latest-only slot for renders, `request_kept` is for jobs that must not be dropped, such as imports and the pixels for Save; a job that panics answers with an error and the worker carries on, so never set `panic = "abort"`).
- Rust, tools: `tools.rs` (`Helper` runs one process per command through temp PNG files and can stop the one at work, which an import does; `Toolbox` knows what works here; the model download), `enhance.rs` (when Enhance is offered and by which factor). The helper is `src-tauri/helper/macos/sticker-helper.swift`, built by `src-tauri/build.rs` into `binaries/`; its command line contract is `helper/CONTRACT.md`.
- Rust, app: `menu.rs` (menu bar; commands go to the webview as the `menu` event), `settings.rs` (View menu settings, saved with tauri-plugin-store), `scroll.rs` (macOS scroll monitor: labels each scroll wheel / touch / pinch and sends it to the webview).
- Webview (`src/editor/`), logic: `geometry.ts` (Recipe → Recipe functions for spec 6.1–6.8; sizes come from the image, its per-frame trim boxes and `cuts`, what the tools left of it by `toolsKey`, so nothing waits for a render; `sourceRect` is what of the Source Image goes into the tools, `contentRect` what is drawn of their result; a change of size keeps the content as far off its centred place as it was, so nothing drifts; also the crop box to and from screen pixels), `snap.ts`, `view.ts` (zoom and pan), `store.ts` (zustand + zundo; the Recipe is history, and the phase and lock ride along with each step; `arrive` runs a change's tools before it is made, fills `cuts`, and `run` numbers the run so that a discarded one is ignored; `loading` is an import, `isBusy` is either; `noticeLine` works out the notice strip's line from `notice`, `toolNotice` (what failed in the last tool run, gone with the next change) and `progress`; `withoutSubject` says whether the Tools section shows 'No subject found'), `commands.ts` (menu commands and plain keys), `scroll.ts`, `import.ts` (taken during a tool run), `tools.ts` (runs the tools; knows no store), `availability.ts` (which tools work, the model download), `enhance.ts` (the rules of `enhance.rs` again, for the buttons; both are tested against `enhance.fixture.json`, which the Rust test writes), `pixels.ts` (RGBA reply → canvas; also decides which Recipe changes need new pixels).
- Webview, components: `CanvasView.tsx`, `Artwork.tsx` (what the Canvas looks like; compared pixel by pixel with Rust's `compose` in `artwork.test.ts`), `CropTool.tsx` (react-image-crop as an HTML overlay over the Stage, not Konva; its look is in `src/index.css`; the dimming is our own `box-shadow`, because WebKit blurs the library's large SVG mask), `Draggable.tsx` (the Konva drags: content and Canvas edge handles), `Inspector.tsx` (with a tool on, its Frame slider is 'late': only the thumb moves until release; Edge and the Enhance factors share `Strip`/`StripButton`), `icons.ts` (the few symbols Lucide lacks), `NumberBox.tsx`, `Shell.tsx` (toolbar, Suggestion bar, notice strip), `SaveDialog.tsx` (its texts and the 'Replace the file?' question are in `save.ts`). While the store's `saveOpen` is true, menu commands, drops, pastes and plain keys do nothing to the image; a new command must respect it (`onMenu` does this for the menu).
- Editing in the store: `commit(change)` is one undo step; `preview(change)` shows a `draft` Recipe while something is dragged and `commitDraft()` records it. `nudge` merges bursts. Never set the Recipe any other way.
- View changes the user asks for go through `userView`, which ignores them while something is dragged (`draft` or `cropDrag`); `setView` and `zoomToFit` are for the app's own.
- `render` names the image id it is for, so a late render can never draw the wrong image. `CanvasView` keeps what it last showed until the new pixels arrive; a change of Scale alone stretches the old bitmap at once. The handles belong to what is shown and are dead while it is an older state. After Apply the Crop box stays drawn, dead, until the cropped pixels arrive (store `appliedBox`, `cropOnScreen`). When the Canvas changes size, the view moves so that the content stays on the same screen pixels.
- The inspector is hidden only while the Suggestion is shown (store `phase`), with no close control; Revert to Suggestion hides it again (user decisions, spec 5.4). The phase rides in zundo history but only Recipe changes record a step. It lies over the right of the Canvas area; the Canvas is always centred in the part left of it, so nothing moves (checked by pixel-diffing screenshots: 0 changed pixels outside the inspector).
- Spinners (TKT-59, spec 7.1): the store's `longWait` goes on once `isBusy` has lasted `SPINNER_AFTER_MS` (1 s, a subscriber at the end of `store.ts`); `atWork` is the tool Rust says is running (`run_tools` takes a `Channel<ToolAtWork>`, told in `pipeline.rs`'s `run` right before the helper is asked); `spinners(s)` says where one turns (`strip`, `title`, `canvas`), and `noticeLine` adds 'Building Suggestion'. `Spinner.tsx` is the one spinner (also the Save dialog's); it keeps its place when hidden. The load spinner and the empty prompt share `Middle` in `CanvasView.tsx`.
- One number, `--default-transition-duration` in `src/index.css` (150 ms), is the fade of every control, the padlock, the inspector and tooltips. Anything new that changes on a click uses a `transition-*` utility, so that it fades with them.
- Checking the running app: `screencapture` may lack Screen Recording permission, and scripted clicks need Accessibility permission, which the user has not given; don't ask for it. In TKT-23 and TKT-29 a temporary command-file thread worked (`eval` JS that imports `/src/editor/store.ts` and sends mouse events, WKWebView `takeSnapshot`, scrolls posted with `NSApp.postEvent`), started with `ActivationPolicy::Accessory` and a `focus: false, alwaysOnBottom: true` window so it never takes focus. Remove it afterwards. The scripted harness is `.scratch/sticker-editor/app-harness/` (README there); its `hook.sh on` no longer matches `lib.rs` (it looks for `render, settings])`, but the handler list now ends `download_enhance_model])`), so in TKT-59 the `lib.rs` part was patched by hand in the copy: fix that line in `hook.sh` before using it again. For the user's hand test of something that only shows during a long wait (TKT-59): a copy built with `CI=true bunx tauri build --debug --no-bundle`, its own `identifier` and window title, and a `std::thread::sleep` before each helper call and in the import; the user starts `src-tauri/target/debug/meme-cutter` from the prompt with `!` and quits it with Cmd+Q. Easiest (TKT-36): put the hook in a copy of the repo in the scratchpad, built with `bunx tauri build --debug --no-bundle` and another `identifier`, so neither the repo nor the user's settings are touched. A page script can't replace Tauri's `invoke`, so slow a command down in that copy's Rust code. `~/Library/Application Support/io.github.unyin.memecutter` now holds the user's own settings: leave it. Never script key events, focus or the clipboard: the user is often typing in another app. In TKT-41 to TKT-59 it worked best in a full copy of the repo outside the project, built with `bunx tauri build --debug --no-bundle`: a thread in its `lib.rs` runs a JSON list of scripts and snapshots, logs the answers and quits, so the user's own app and files are never touched. After `tauri dev` in such a copy, build it again, or its binary waits for the dev server.

## Where things are

- **What to build**: `.scratch/sticker-editor/spec.md`, signed off 2026-12-21. It is the only source of detail; tickets point into it by section number. If building shows the spec is wrong, ask the user, then update the spec and note it on the ticket.
- **Build epic**: `MAP-2` "Build: Meme Cutter v1" (`trekker epic show MAP-2`). Seven milestone tickets tagged `build:milestone`, each with subtasks and a "Done when" check:

  | Ticket | Milestone | Waits for |
  |---|---|---|
  | TKT-13 | Probe: chained Enhance passes (completed) | none |
  | TKT-17 | Skeleton: Tauri app, Recipe, worker, RGBA preview (completed) | none |
  | TKT-23 | Import (completed) | TKT-17 |
  | TKT-29 | Editor (completed) | TKT-23 |
  | TKT-36 | Save (completed) | TKT-29 |
  | TKT-41 | macOS tools (completed) | TKT-29, TKT-13 |
  | TKT-47 | Release (completed; its MX check TKT-52 was merged into TKT-53, passed 2026-12-30) | none |

  Subtasks share the TKT number sequence, which is why the milestone numbers jump.
- **Planning history**: epic `MAP-1` (completed), tickets TKT-1 to TKT-12. Every decision is already in the spec; read a ticket's comments only to learn *why* something was decided.
- **Repo**: https://github.com/unyin/meme-cutter-for-telegram (public, MIT). The TKT-9 prototype is on the throwaway branch `prototype/tkt-9-editor`, local only (deleted from GitHub 2026-12-30 by the user; never delete the local branch): reference only, never merge, don't build on its code.

## How to work a milestone

- Claim it, work its subtasks in order, and mark each subtask completed as it's done so the board shows progress.
- Add a checkpoint comment (`-a agent`) before any context reset: done, next, files touched.
- When the user decides something, save it as a `-a user` comment straight away.
- Before marking a milestone completed: check its "Done when", add a summary comment, update `LIBRARIES.md` for any library added or changed (with version), and update this file. Commit; push only when the user says so (typing `/session-end` counts).

## Before the user tests by hand

- Run `review-cycle` until it converges first, then the automated tests (user, 2026-12-24), then hand over a short manual checklist (user rule, 2026-12-22). Models the user set: reviewers Opus at medium effort, fixes Sonnet at high effort.
- Don't edit code while the user has the app open: live reload resets their session. Make and test the change in a scratch copy (`git archive HEAD`), then apply it as a patch once they have quit.

## How the user likes decisions asked

The global `decision-round` skill (in `~/.claude/skills/`, not in this repo) holds the format and the check against earlier decisions. Specific to this project:

- For visual choices, show the results (e.g. on Telegram dark and light backgrounds) before asking. Serve local image pages with `python3 -m http.server`, because Brave won't load images from a file:// page in ~/Documents.
- Before a "confirmed", have a table ready of what is a library and what is bespoke (with line counts).

## Standing rules

- When the user dislikes a design, ask what they want before making anything. When they name a fault, change that and nothing else (user, 2026-12-24).
- Build files don't pile up: use one scratch copy of the app at most, delete it at the end of the session, and tell the user when `src-tauri/target` is over about 10 GB (user, 2026-12-23).
- The folders `spm-wt` and `stickerpack-maker` beside this repo are an earlier, abandoned version. The user may still draw on them: never delete or change them.
- When a ticket is finished, stop. Start the next one only when the user clearly says so; an answer to a side question is not a yes (user, 2026-12-23).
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
