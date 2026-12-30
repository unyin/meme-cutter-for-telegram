# Spec: Meme-to-Telegram sticker editor

Status: **Signed off by the user, 2026-12-21** (TKT-12).

A compact Tauri 2 desktop app that turns one meme image at a time into a Telegram **Sticker** or **Pack Icon**, ready to upload by hand through the @stickers bot.

- **Vocabulary**: `GLOSSARY.md` is canonical. Capitalised terms (Source Image, Canvas, Placement, Recipe, …) mean exactly what it says. This spec does not repeat the definitions.
- **Libraries**: `LIBRARIES.md` is canonical for every library, version and licence. This spec names libraries only where it says what they do.
- **Decisions**: every rule here comes from a resolved ticket on Trekker epic `MAP-1` (TKT-1 to TKT-11). The ticket is given in brackets so a builder can read the reasoning.
- **Prototype**: branch `prototype/tkt-9-editor`, folder `.scratch/sticker-editor/prototype-editor/` (React + shadcn/ui + react-konva). It shows the agreed layout and interactions. It is throwaway: never merge it, don't build on its code.

---

## 1. Product

- **Name**: the app is called **Meme Cutter** (Launchpad, menu bar, Dock; Apple advises a short name under 16 characters). The full name **Meme Cutter for Telegram** is used in the window title, the About box, the README and the repo. [TKT-12]
- Tauri 2 desktop app, React webview, Rust core. macOS first; Windows and Linux built by CI in the same release. [TKT-1, TKT-11]
- Public open-source repo (MIT). Personal use: no accounts, no analytics, no network use except the one-time Apple model download. [TKT-1]
- One Source Image at a time. Output is a Sticker or a Pack Icon, chosen with a switch in the toolbar. [TKT-1]
- Output is always a static image. [TKT-1]

## 2. Telegram limits

Tested against the live @stickers bot. [TKT-1, TKT-7]

| Output | Size | Formats | Byte cap the app enforces | Real bot limit |
|---|---|---|---|---|
| Sticker | one side exactly 512 px, the other 1–512 px | WebP or PNG | **512,000 bytes** (safety margin) | 524,288 bytes |
| Pack Icon | exactly 100×100 px | WebP or PNG | **128,000 bytes** | 131,072 bytes (the 32 KB figure is not enforced for static icons) |

- A transparency channel is saved **only when the image has transparent pixels**. The bot accepts opaque PNG and WebP with or without one. [TKT-7, TKT-1 CMT-9]
- The app never writes a file over its cap. [TKT-1]

## 3. Flow

1. The user brings in a Source Image (section 4).
2. The app shows the **Suggestion** at once. [TKT-1] A new image always opens as a **Sticker**, even if the last one was a Pack Icon: a pack has one icon and up to 120 stickers. [TKT-23, user]
   - Sticker: Trim. The Canvas's longest side is 512 and the other side follows the content's proportions. The content is drawn at the largest size up to 100% Scale that fits, centred.
   - Pack Icon: Trim, then the content is drawn at the largest size up to 100% Scale that fits inside 100×100, centred.
   - **On Macs where Enhance is available**, when the trimmed image is smaller than the target (longest side under 512, or under 100 for a Pack Icon), the Suggestion also turns Enhance on at the suggested factor and Fits the result (section 6.8). Opening such an image waits for Enhance (about 0.1–0.3 s; up to 2.7 s on the first-ever run). So the Suggestion can differ between a Mac and other systems. [TKT-12]
   - Remove background is never part of the Suggestion.
3. The bottom **Suggestion bar** offers **Manual / Adjust / Revert to Suggestion**. [TKT-1, TKT-9, TKT-55]
   - A Suggestion that is right as it is gets saved with Save…. There is no Confirm button: it would only repeat Save…. [TKT-55, user]
   - Adjust starts from the Suggestion and opens the inspector.
   - Manual resets to the untouched Source Image and opens the inspector.
   - Both work the same way while editing: they throw the edits away and start again, with the inspector left open (one undo step). [TKT-29, user]
4. **Revert to Suggestion** throws away edits and goes back to the Suggestion (one undo step). [TKT-9, TKT-10]
5. Save (section 9).

The Suggestion is computed in Rust and returned as a Recipe. It is **not** re-run on a frame change or an Orientation change. [TKT-10, TKT-11]

## 4. Import

### 4.1 Ways in [TKT-10]

- **Drop** a file on the window (Tauri drag-drop events). Several files dropped: the first opens, the notice strip says 'Opened 1 of N'.
- **Open…** (Cmd+O), via tauri-plugin-dialog.
- **Paste** (Cmd+V), checked in this order:
  1. Cursor in a text or number box: normal text paste, nothing else.
  2. Finder file reference(s): open the first as if dropped. Ignore the Finder icon image that comes with it.
  3. Image data: opens as an image named 'Pasted image' (also its default save name).
  4. Text: notice 'Clipboard holds text, not an image'. Links are not downloaded.
  5. Anything else or empty: notice 'Clipboard has no image'.
  - Clipboard access is clipboard-rs called directly from two Tauri commands: files first, then the clipboard's own image bytes (PNG, else TIFF on macOS) in memory, read raw so an embedded colour profile survives; Linux file URIs are percent-decoded. [TKT-11]
  - Known limit: a GIF copied from a browser usually arrives as a single still.
- With no image open, the Canvas area shows 'Drop a meme here, or paste one' and an **Open…** button. [TKT-23, user]
- A drag that carries no file (often one from a browser or a chat) gets a note (section 7). [TKT-23, user]
- The editor takes no input while an image loads, so an edit made meanwhile can't be lost. [TKT-23]
- Any way in that would replace unsaved edits asks **'Discard changes?'** first (tauri-plugin-dialog).
- A tool that is running counts as an unsaved edit: an import is taken while it runs (the first text recognition takes half a minute or more) and asks at once. **Cancel** lets the tool finish and its change is made. **Discard** drops the run: nothing it does later shows, and its helper process is stopped, so the new image doesn't wait for it. While an image loads, another import is ignored. [TKT-41, user]

### 4.2 Decoding [TKT-10, TKT-11]

- Formats: whatever the `image` crate decodes: JPEG (.jpg/.jpeg/.jfif/.jpe), PNG, WebP, GIF, BMP, TIFF.
- The format is read from the **file contents** (`image::ImageReader::with_guessed_format`), never from the extension. A wrong extension gets a neutral note: '<name> is really a WebP file. Opened anyway.' The JPEG extensions count as one format. Files are never renamed.
- A failed decode never replaces the current image; the error goes in the notice strip (red). That includes a decoder that crashes on a corrupt file: the worker catches it and carries on (so the release build must not use `panic = "abort"`). [TKT-23]
- **Size limits** [TKT-1]: either side over 5120 px is rejected before anything else, with an error telling the user to shrink it. There is **no lower limit**: TKT-1's 52 px floor and its import-time upscale dialog are dropped. A small image opens like any other and stays at its own size unless Enhance enlarges it. [TKT-12]

### 4.3 Colour and orientation [TKT-10, TKT-11]

- EXIF orientation is applied silently on import. The upright pixels are the Source Image.
- Everything is converted silently to sRGB with moxcms and saved with no profile. Untagged means sRGB. Display P3, Adobe RGB and other profiles convert silently.
- **CMYK**:
  - JPEG with an embedded profile: decode with zune-jpeg to CMYK, invert, convert with moxcms using that profile (matches ColorSync within a mean difference of 0.8). The `image` crate ignores embedded CMYK profiles, so it can't be used for this path.
  - TIFF with an embedded profile: the same conversion, with the `tiff` crate giving the raw CMYK (TIFF stores 255 as full ink, so no inversion). Every TIFF's profile is read with `tiff` directly, because `image` drops a profile that is large next to the picture. [TKT-23, user] Known limit: planar CMYK and CMYK with alpha can't be decoded by `image`, so those files give an error.
  - Without a usable profile: the `image` crate's simple formula.
  - No bundled CMYK profile.
  - Either way, a neutral note: 'Converted from CMYK to RGB. Colours may differ slightly.' No 'convert?' prompt: WebP/PNG can't hold CMYK and Telegram assumes sRGB.

### 4.4 Animated GIF and WebP [TKT-1, TKT-10]

- Frame 1 is used first.
- A **Frame** section sits at the top of the inspector: slider, 'n of N', previous/next buttons; 'Saves as a still image' is the tooltip of 'n of N' [TKT-41, user]. Its space is reserved for every image so nothing jumps.
- Changing the frame keeps every edit (Orientation, Crop, Canvas, Placement, tools). It is one undo step. The Suggestion is not re-run.
- Trim cuts each frame on its own, so in an animation with transparency the content can shift, or hang past the Canvas, when the frame changes. [TKT-23, user]
- Decoded frames are kept in memory up to 1 GB; the rest are left out, with a note. A file that breaks part-way opens with the frames before the break, with a note. [TKT-23, user] Known limit: `image` can't open a cut-short WebP that declares EXIF or XMP (stored after the frames), or one cut within the first few bytes of a frame, so those give an error.

## 5. Editor screen

Layout A (Apple Photos / Preview style) in Telegram-style dark colours with a blue accent. See the prototype. [TKT-9]

**Rule for the whole UI** (user's global rule): no flicker and no layout jumps. The Canvas stays still while panels, tools or options change. Elements that update keep a fixed size; only their contents change. Everything a click changes starts to change in the same frame. Controls, the padlock, the inspector, tooltips and dialogs fade together over 150 ms, one number in `src/index.css`; the image changes at once. [TKT-56, user]

### 5.1 Top toolbar [TKT-9, TKT-10]

File name · **Sticker / Pack Icon** switch · fixed-size **Undo / Redo** buttons · **Zoom out / Actual size / Zoom in** buttons, as in Apple's Preview (Actual size is 100%; Fit is Cmd+0) [TKT-55, user] · fixed-width **view zoom %** readout · **Save…** · the **pointer tools** Move / Brush / Wand, one button each (6.11) [TKT-63, user]. Where the group sits and its icons are part of the V2 toolbar layout, shown as pictures before it is decided.

**Settings strip** [TKT-63, user]: a strip of fixed height (about 36 px) under the toolbar, always present, whose contents follow the pointer tool (6.11). Only its contents change, so the Canvas area never moves.

### 5.2 Canvas area

- Fills the middle and never moves when the inspector or tools open or close.
- **View zoom and pan** (required, not prototyped) [TKT-9 CMT-21, TKT-12]: a mouse scroll wheel or a trackpad pinch/spread zooms; middle-mouse drag or a trackpad two-finger scroll pans. Holding Space and dragging with the left button pans too, whatever pointer tool is on and also while the crop box is open; while Space is held, a left press pans and does nothing else. Space does nothing while a number box or a button has focus. [TKT-63, user] Above 100% view zoom the preview shows hard pixels; below 100% it smooths. [TKT-11]
  - Range 25%–800%. A new image opens at Fit. Cmd+0 = Fit, Cmd+1 = 100%, Cmd+= / Cmd+− step. Zoom centres on the pointer.
  - View menu › **Scroll zoom**: **Automatic** (default) or **Manual**. Saved between launches (section 10).
  - **Automatic, macOS**: a wheel event can't say which device sent it, and WebKit doesn't give the page the native gesture phase. So Rust reads it: a local `NSEvent` monitor (objc2-app-kit) looks at each scroll's `phase` / `momentumPhase`. A phase means a trackpad or Magic Mouse, so it **pans**; no phase means a wheel mouse, so it **zooms**. This includes smooth-scrolling mice such as a Logitech MX with Logi Options+, whose precise deltas fool other checks. Rust forwards every Canvas scroll to the webview already labelled, and the webview ignores its own wheel events over the Canvas, so the first scroll of a gesture is never handled the wrong way. Precise wheel deltas are scaled down to line-like steps so zoom speed stays even.
  - **Automatic, Windows/Linux**: a guess from the wheel numbers (a notched tick, `wheelDeltaY` a multiple of 120 with no sideways movement, zooms; anything else pans).
  - Pinch (a wheel event with Ctrl set) always zooms. Cmd+scroll always zooms.
  - **Manual**: scroll pans, Cmd+scroll or pinch zooms, middle-drag pans (as in Figma). No detection.
  - **Check on hardware**: several projects report that a Logitech MX with smooth scrolling sends no phase, but this is unproven. Test once with a real MX before release.
  - No library does this: `wheel-gestures` (npm) detects momentum, not the device, and no Rust or Tauri crate exposes the phase.
- At 100% view zoom the preview **is** the export, pixel for pixel (section 13.3).

### 5.3 Bottom Suggestion bar [TKT-9, TKT-10]

- Left: the **notice strip**. One line, fixed height, always present, blank when idle. Errors in red; notes neutral with an × to dismiss. Notices use it, except where section 7 says otherwise.
- Right: **Manual / Adjust / Revert to Suggestion** (greyed while the Suggestion is shown). [TKT-55, user]

### 5.4 Inspector (right, fixed width; opened by Adjust or Manual) [TKT-9, TKT-10, TKT-8]

- Everything in it fits without scrolling at the default window size (1280 × 820). [TKT-41, user]
- It is the tool window: hidden only while the Suggestion is shown, open the whole time after Manual or Adjust. There is no control to close it. Revert to Suggestion shows the Suggestion, so it hides the inspector; undoing the Revert brings the edits and the inspector back. It lies over the right of the Canvas area, and the Canvas is always centred in the part left of it, so showing it moves nothing. [TKT-17, user]

Sections, top to bottom:

1. **Frame** (animated files; space reserved always) — section 4.4.
2. **Canvas** — rows `Height [box] [512]`, `Width [box] [512]`, `[512×512] [Shrink canvas to image]`. A small padlock stands between the label and the box of the side that is locked; its space is always reserved. The 512 buttons carry a rectangle with a two-way arrow along its longer side (on the left for Height, on top for Width), 512×512 a square. [TKT-54, user] Pack Icon: fixed 100×100, controls disabled.
3. **Size** — slider, Scale % box, drawn Height and Width boxes (both always shown, each editable, keeps proportions), **Fit**, **Fill**, each with its icon (a frame partly filled; a frame filled, with the image running past two sides). [TKT-54, TKT-57, user]
4. **Enhance** — row 1: 'Enhance' with a toggle switch. Row 2: four fixed-size segmented buttons **2× 4× 8× 16×**; the suggested factor is preselected and marked with a small dot; unavailable factors are greyed with the reason as a tooltip. Present with the same height on every OS (section 6.8). [TKT-12]
5. **Position** — X, Y, **Center**, Overhang readout clockwise `T R B L` in px (amber when above 0).
6. **Tools** — **Trim transparency** with its note beside it (6.5); Remove background + **Keep text** checkbox + **Edge** as four joined buttons, 0 to 3 px [TKT-57, user]; **Crop…** / **Reset** (the crop) and four fixed-size icon buttons Rotate left, Rotate right, Flip horizontal, Flip vertical, all on one row; the size of the open crop box, or else 'No subject found', stands beside the section's title. [TKT-41, user]

Number boxes commit on Enter and clamp to their range, and re-sync after every Enter (typing 600 into a 512 side snaps back to 512). [TKT-9 CMT-22]

## 6. Editing behaviour

Every change listed here is one undo step unless it says otherwise (section 8).

### 6.1 Canvas [TKT-1, TKT-9]

- Sticker: each side has a **512 lock button**. The locked side is 512 and its box is read-only; the other side is editable, 1–512. Locking the other side makes it 512 and leaves the first side at its value (512×300 becomes 512×512). Content stays centred. No swapping.
- **512×512** preset: one click.
- **Shrink canvas to image**: shrinks only the non-512 side to the drawn content.
- Live resize by dragging Canvas edge handles or typing. While one edge is dragged, the content stays fixed relative to the opposite edge. Edge drags are whole Canvas pixels.
- **Shift+drag on a Canvas edge handle** snaps it to the image's edges (8 px magnetism, guide line). [TKT-9 CMT-21]
- Pack Icon: always 100×100.

### 6.2 Size (Scale) [TKT-1, TKT-9, TKT-11]

- Scale is a percentage of the image's own pixel size (after Enhance, of the enhanced image); **range 1–100%**, the same for every image, so that every image fits a Pack Icon. Stored exactly, shown with 2 decimals, can be typed. [TKT-29, user; TKT-12 had 10–100%, TKT-1 10–1000%]
- **No plain enlarging**: content is never drawn larger than its own pixels. The only way to enlarge is Enhance (6.8). Where Enhance is unavailable (Windows, Linux, macOS before 26), a small image stays at its own size inside the Canvas, with transparent space around it. That is still a valid Sticker. Windows and Linux developers can add their own upscaler through the helper contract (section 14).
- The drawn width and height are whole pixels.
- **Fit**: of the two Scales that exactly cover a Canvas side, the larger if nothing hangs off at it (drawn sizes are whole pixels), else the smaller, never past 100% [TKT-41]. The proportions decide: 1000×200 on a 512×100 Canvas is 500×100 [TKT-41, user]. **Fill**: covers the Canvas with overflow hanging off, but never past 100%, so a small image may not cover it.
- Whenever only the Scale changes (slider, typed sizes, Fit, Fill, Undo), Konva stretches the last bitmap at once, so the image changes in the same frame as the controls. Rust's resized bitmap then replaces it at the same size and position (no jump); while the slider is dragged, that waits for the release. [TKT-56, user]

### 6.3 Position and Snap [TKT-1, TKT-9]

- Position is always whole pixels. Arrow keys move 1 px (see 8 for how nudges merge in undo).
- Plain drag: no snap.
- **Shift+drag**: content edges snap to Canvas edges.
- **Alt+drag**: content centrelines snap to Canvas centrelines.
- **Shift+Alt+drag**: the midpoint of a content edge snaps to the midpoint of the matching Canvas edge.
- Magnetism starts at 8 px. Guide lines show whenever it snaps.
- **Center** button centres the content.
- **Content past the Canvas edge is allowed**: the Overhang readout shows it, and the Save dialog warns (section 9). It never blocks saving.

### 6.4 Crop [TKT-9, TKT-1 CMT-20]

- A deliberate tool. **Crop…** opens a crop box over the image: 8 handles, drag inside to move, rule-of-thirds lines, the outside dimmed. The box shows its size and snaps in **Canvas pixels**.
- **Apply** (Enter) or **Cancel** (Esc). **Reset crop** removes it.
- Stored in Source Image pixels. Keeps Scale. The visible pixels don't move on Apply or Reset.
- Crop overrides Trim.

### 6.5 Trim [TKT-1, TKT-9]

- Removes fully transparent rows and columns at the edges only.
- Edges that touch-ups made transparent count too (6.10): while Trim is on and there is no Crop, the Trim after the tools runs whenever Remove background cut something or there are touch-ups, and the 'Nothing to trim' check looks at the image after them. Enhance still decides on the size before them, as it does before Remove background. [TKT-62]
- When there is nothing to trim, the UI says so (the button explains instead of doing nothing silently).
- The button is labelled **Trim transparency**. Beside it stands nothing while it can be used, else 'Nothing to trim' or 'Off while cropped'. With Remove background on, there is nothing to trim once its result is known to fill the whole image and the Source Image has no transparent edges. [TKT-41, user]

### 6.6 Orientation [TKT-10]

- Rotate left (Cmd+L), Rotate right (Cmd+R), Flip horizontal, Flip vertical. 90° steps only; one shared orientation value, 8 states.
- Applies to the Source Image before everything else (the same stage as the EXIF fix).
- The Crop box turns and flips with the image, so the same content stays cropped.
- Placement keeps its centre and Scale (drawn width and height swap on a turn). The Canvas is unchanged.
- One undo step each. The Suggestion is not re-run.

### 6.7 Remove background (macOS 14+) [TKT-4, TKT-8]

- Apple Vision subject lifting through the helper (section 14). All subjects found are kept. When it finds none, the helper asks again with a black margin of a tenth of the longest side around the picture: Vision misses subjects in some frames that it finds in the next, and with the margin it found them in frames 2 to 5 of the test animation, and nothing false in the pictures without a subject. A second answer that keeps the whole picture counts as none. [TKT-41, user] If that finds nothing either, it asks about overlapping parts of the picture, each about two thirds of the shorter side (at most 6 × 2; longer ones along a very long side; none for a picture whose shorter side is under 96 px), and joins the answers, for subjects too small for Vision to notice in the whole. A subject cut through by a part's border is left out. Known limits: coloured shapes such as chat bubbles or chart bars can be taken for subjects, and of several small photos some can be left out. There is no sensitivity setting, because Vision's confidence can be as low for real small photos as for such shapes. [TKT-58, user]
- Cut-outs of one image lie on one grid of whole Canvas pixels: each side is rounded by itself, so switching Keep text, Edge or the tool, in any order, moves nothing. The grid turns with the image, so turns and flips keep the size. [TKT-41, user]
- **No subject**: turning Remove background on in a still image then changes nothing, and the note says why. In an animation it goes on all the same, so that the frames that do have a subject are cut. [TKT-41, user] Once it is on, a change (frame, Crop, turn, …) whose result has no subject keeps it on: that image is shown uncut, with the note, and a later one with a subject is cut again. Each frame is cut to its own box, so while it is on, changing the frame moves the Placement to keep the visible pixels still (4.4). [TKT-41]
- **Keep text** checkbox, checked by default: Vision text-line boxes (accurate recogniser) are added to the subject mask, so captions survive, each line with its own background as a box.
  - While Remove background is on, toggling the checkbox cuts out again at once and is one undo step. While it is off, it runs nothing, is not an undo step, and is what turning Remove background on will take. [TKT-41, user]
  - The value is a field of the Remove background step in the Recipe; the checkbox shows it, after Undo as well.
- Notices: 'No subject found' (a normal result, e.g. screenshot memes); 'Preparing text recognition (first time only)', shown once a run takes 3 s, longer than any warm one (the first run took 30–53 s; an update of the helper at the same path stayed fast, 0.4 s [TKT-42]).
- About 0.15 s per run once warm, also when it asks twice; up to about 0.3 s when it asks for parts.
- **Edge**, 0–3 px, default 0 [TKT-12]: shrinks the cut-out edge by N px and softens it over the same width, to remove halos. Done in Rust on the alpha channel (imageproc erode and blur) right after Remove background and the wand clicks (6.10), so changing it never re-runs the helper; around a wand click's area it cleans the fringe the same way. Its own Recipe field, no longer part of the Remove background step [TKT-62]; each change is one undo step. Fixed size; available while Remove background is on **or at least one wand click exists** [TKT-62, user]; otherwise disabled, with the last pick still outlined: turning the tool on, or a first wand click, takes it. A new image starts at 0. [TKT-57, user]

### 6.8 Enhance (macOS 26+) [TKT-1, TKT-4, TKT-8]

- Apple VideoToolbox Super Resolution. Apple only does 4×, so every factor is built from 4× passes:

  | Factor | Made by | Available when the image (after Crop, or else Trim) has a longest side of |
  |---|---|---|
  | 2× | one 4× pass, then halve (Lanczos) | under 512 px |
  | 4× | one 4× pass | under 512 px |
  | 8× | two 4× passes, then halve | 256 px or less |
  | 16× | two 4× passes | 256 px or less |

  The 256 px limit keeps the second pass's input at 1024 px or less, inside Apple's 1920 px input limit and clear of its blank-output bug. Two chained passes were probed in TKT-13 (40 px cartoon, 64 px transparent cut-out, 64 px photo with text, 256 px cartoon): no blank output, about 0.2–0.35 s for small inputs and about 1 s at 256 px. The user judged them clearer than one pass followed by Lanczos, so 8× and 16× stay as specified.
- **Enhance is a toggle in the Recipe, not a one-off change.** It sits after Crop in the pipeline, so it always works from the original pixels and re-runs by itself whenever the Crop changes. Without a Crop, Trim cuts transparent edges before it, so a small picture with wide transparent edges counts as small. [TKT-41, user] An enhanced image is never enhanced again.
- **Available** only while the image after Crop (or else Trim) is smaller than the target: longest side under 512 px (Sticker) or under 100 px (Pack Icon). Otherwise the toggle is off and disabled with 'Already large enough'. So its input is always under 512 px: re-runs take about 0.1–0.3 s warm; the worst cold first run measured 2.7 s (at 1080 px).
- **Factor**: the **suggested** factor is the smallest one that brings the longest side to the target (512 or 100), and it carries a small dot. The Recipe stores 'suggested' until the user clicks a factor. A factor the user picked **sticks** across Crops. If a Crop makes it unavailable, it falls back to the suggested one. A bigger factor than the suggested one gives room to push parts of the image off the Canvas with the Size slider. Clicking a factor while the toggle is off turns Enhance on. While it is off all factors are dimmed, and the picked one keeps its blue border. [TKT-41, user]
- **After Enhance turns on** (or the factor changes), the enhanced image counts as the new 100% and the content is **Fit** to the Canvas, centred. Enhance plus Fit is one undo step.
- **A Crop that makes the image large enough turns Enhance off** (part of the same undo step as the Crop).
- Toggle and factor changes are one undo step each.
- Transparency: Super Resolution makes everything opaque. The helper upscales the colour with transparent pixels left black, upscales alpha with Lanczos, divides the colour by the upscaled alpha (CIDivideBlendMode, alpha clamped to ≥ 1/255) and puts the alpha back. For 8× and 16× the colour goes through both passes over black and the divide runs **once, after both**, against the alpha upscaled 16× with Lanczos (TKT-13: dividing after each pass came out slightly fuzzier).
- Apple bug: with the long side over 1024 px and the short side 128 px or less, it silently returns blank white. Unreachable under the 512 px and 256 px rules. It also returns nearly black for any side under 4 px. [TKT-42] A blank-output check shows 'Enhance failed' and leaves the image at 100%. No padding, no dialog.
- **Model download**: the model (MobileAsset `com.apple.videoeffect.ISR`, isrnet_4x, 66 MB) downloads once, started by the first time Enhance turns on (by the user or by the Suggestion), as its own helper process (never on the worker), with progress in the notice strip. A failed download returns to 'download required', so retry is just another click. The download itself is untested and is **not** a release check (user decision, TKT-12): the model was already on the user's new Mac and may come preinstalled; the failure handling above covers a download that goes wrong.

### 6.9 Mac tools on other systems [TKT-11, TKT-4]

- Remove background and the Enhance section are **shown on every OS**, so the inspector is identical everywhere.
- macOS: start disabled; enabled by the helper's `caps` answer at startup.
- Old macOS: disabled with the reason (e.g. 'Needs macOS 26 or later').
- Windows and Linux: disabled with the tooltip 'Uses Apple's on-device tools, unavailable on this OS'.

### 6.10 Touch-ups [TKT-62, user]

A **Touch-up** is a hand-made change to which parts of the image are transparent: a paint brush stroke (erase or restore) or a magic wand click. How the brush and the wand look and behave is TKT-68 and TKT-69; how the Canvas switches between moving, painting and picking is 6.11. This section is how touch-ups live in the Recipe.

- **Any image.** Touch-ups work with Remove background on or off: on a cut-out, on a meme where Vision found no subject, on an image that is already transparent.
- **Stored** in the Recipe as one list, in the order made. Every position is in Source Image pixels **before Orientation**, with fractions, and never changes after it is made; Orientation, Crop and Enhance are applied when the touch-ups are drawn. So no turn, flip, Crop or Enhance change ever rewrites them.
- **Brush stroke**: its points, its size and softness (TKT-68), and erase or restore. Rust draws it at the resolution of its stage, so it stays crisp at any Enhance factor.
- **Wand click: frozen.** At the click, the area is filled from what the Canvas shows at that moment (transparent pixels are walls; tolerance and colour distance are TKT-69), traced to an outline as precise as the pixels clicked on, and stored as that outline. It is never run again. Known limit: if Enhance goes higher after the click (e.g. clicked at 2×, then 16×), the outline is as coarse as the pixels it was clicked on, up to 16 px steps; Edge softens it. Clicking after Enhance avoids it, and the Suggestion usually turns Enhance on first.
- **Stage order** (13.2): Remove background → wand clicks → Edge → brush strokes → Trim again. Edge cleans Vision's border and the wand's areas alike (6.7); brush strokes land exactly as drawn, untouched by Edge, and where a stroke and a wand click overlap the stroke wins, whichever came first.
- **Erase** makes pixels transparent. **Restore** paints back the original pixels (Enhance's result, before Remove background) at full strength wherever a wand click, an erase stroke or Remove background removed them. It can't bring back transparency the Source Image itself has.
- **They stay** through Crop (hidden outside it, back on Reset crop), turns and flips, Enhance on, off or a new factor, Keep text, Edge, Remove background off and on, Sticker / Pack Icon, and a frame change. A frame change keeps them on the same pixels of the Source Image (4.4: every edit is kept); in an animation that moves, they don't follow the content. Undo puts it back.
- **Nothing asks first**: no change makes a touch-up invalid, and every change is undoable.
- **Undo** (8): one step per stroke (on release), per wand click, and for Clear touch-ups.
- **Clear touch-ups**: one button that removes them all; one undo step; disabled while there are none. Its place is part of the V2 inspector layout.
- **Dropped** by Adjust while editing, Manual, Revert to Suggestion and a new image (all undoable but the new image). The Suggestion never adds touch-ups.

### 6.11 Pointer tools [TKT-63, user]

A **pointer tool** decides what a left click or drag on the Canvas does: **Move** (the default; drags the image as in v1), **Brush** (a drag paints a stroke, TKT-68) or **Wand** (a click clears an area, TKT-69). They are what Photoshop calls tools; the spec says "pointer tool" so they are never confused with the inspector's Tools section (Remove background, Crop…, Trim and the rest).

- **Switching**: the group of three buttons in the top toolbar (5.1), the one that is on lit up. Clicking a button turns its pointer tool on; clicking it again changes nothing. The group is greyed while the Suggestion shows and while the crop box is open (the Crop tool is finished with its own buttons first). Crop…, Rotate and Flip stay in the inspector's Tools section.
- **Stays on** after every stroke or click, until:
  - Esc, when no stroke is being drawn (during a stroke, Esc cancels only that stroke, TKT-64);
  - another pointer tool's button;
  - Crop…: when the box closes, by Apply or Cancel, Move is on;
  - anything that hides the inspector: Revert to Suggestion, a new image.
- Sticker / Pack Icon, a frame change and the Save dialog leave it on. The pointer tool is not part of the Recipe and not an undo step; Undo and Redo leave it as it is.
- **Which one is on** shows three ways: the lit button; a cursor of its own over the Canvas area (Brush: its outline at brush size, TKT-68; Wand: TKT-69; Move: as in v1); and at the end of the notice strip, 'Brush · Esc for Move' or 'Wand · Esc for Move' (section 7). Move adds no line.
- **Settings strip** (5.1): Brush and Wand show their settings there (TKT-68, TKT-69). Move shows a quiet grey hint of its keys, such as 'Shift: snap to edges · Option: snap to centres · Space: pan'; the wording follows Axis lock (TKT-65), which may move the snap keys. Greyed while the Suggestion shows.
- **In Brush and Wand**:
  - A left drag paints, a click picks; neither ever moves the image. Arrow keys still nudge.
  - **Holding Cmd** turns the pointer into Move for as long as it is held, as in Photoshop: the cursor becomes Move's, and a Cmd+drag that starts on the image moves it, with Move's snap keys.
  - The Canvas edge handles are hidden, as while the crop box is open, and come back with Move. The Canvas size can still be typed in the inspector.
  - View zoom and pan work as in Move (5.2), Space+drag included.

## 7. Notices (in the notice strip, but for the amber texts and the tooltip)

Several at once share the line, joined with ' · ', in this order: the notice, what failed in the last tool run, work still going on ('Building Suggestion', preparing text recognition, the model download), and last the pointer tool's line (6.11) [TKT-63]. The line is red when any part is an error. × takes the notes away. What failed goes with the next change, Undo, Redo, tool run or image. 'No subject found' stands in the Tools section instead, where the user is looking: an uncut image looks as if the tool were off. It shows exactly while Remove background is on over an uncut image and no crop box is open; after a refused turn-on it goes as a failure does. [TKT-41, user]

| Text | Kind | Source |
|---|---|---|
| 'Opened 1 of N' | note | several files dropped |
| 'Brush · Esc for Move' / 'Wand · Esc for Move' | hint: no ×, goes when Move is on | Brush or Wand on (6.11) [TKT-63] |
| '<name> is really a <FORMAT> file. Opened anyway.' | note | wrong extension |
| 'Converted from CMYK to RGB. Colours may differ slightly.' | note | CMYK import |
| 'Clipboard holds text, not an image' | note | paste |
| 'Clipboard has no image' | note | paste |
| 'That drag has no file in it. Copy the image and paste it instead.' | note | drop |
| 'Long animation: only the first N frames were loaded.' | note | import, over 1 GB of frames |
| '<name> looks cut short: only N frames could be read.' | note | import, animation that breaks part-way or lacks its end marker |
| decode error / too large (over 5120 px) | error | import |
| 'No subject found' | amber text beside the Tools section's title [TKT-41, user] | Remove background: while it is on over an image without a subject, and when turning it on is refused |
| 'Remove background failed' | error | Remove background, after a second try: macOS's text recognition can fail for a moment [TKT-41] |
| 'Preparing text recognition (first time only)' | note | first Remove background |
| 'Building Suggestion' [TKT-59, user] | note | a tool run that has lasted 1 s while the Suggestion is shown (inspector hidden), e.g. Sticker / Pack Icon or a rotation while the Suggestion is shown, with Enhance on |
| 'Saved <name>.webp (N KB)', with a link 'Show in Finder' ('Show in folder' on other systems) that shows the file selected [TKT-41, user] | note | Save |
| 'The saved file is no longer there' | error | that link, when the file was moved or deleted |
| 'Enhance failed' | error | Enhance, also when it fails for an import's Suggestion |
| 'Already large enough' | amber text beside the Enhance switch [TKT-41, user] | Enhance section |
| '8× needs an image 256 px or smaller' | tooltip | Enhance section |
| model download progress / failure | note / error | first Enhance |

### 7.1 Spinners [TKT-59, user]

An image load or a tool run makes the UI inert. Once one has lasted **1 s**, a spinner shows; shorter waits show none ('small waits don't warrant a spinner'). There is no progress bar: macOS reports no progress while it prepares text recognition, so a bar would be a timed guess. One spinner look, the Save dialog's (Lucide LoaderCircle, grey), in up to three places at once, each by its context:

- **Notice strip**, before its text, while there is any text there. The model download always has it, beside its own 'Downloading the Enhance model: N%'. Its place is kept when it is hidden, so the text never moves.
- **Beside the Enhance or Tools title**, for the tool at work right now: Rust tells the webview as each tool starts (`ToolAtWork` over a channel of `run_tools`), so in a run with both it moves from Enhance to Tools. A tool whose result is cached is not at work.
- **Over the Canvas**, centred left of the inspector on a dark disc (the inspector's colour, 85%), only while an image loads. With no image open yet, the 'Drop a meme here' prompt and its Open… button fade out meanwhile, and come back if the load fails.

A run that follows another at once (Enhance failed, run again without it) is one wait. A run that has not yet started a tool (it waits behind a render on the worker) has no tool to point at, so with an empty strip it shows no spinner; that wait is short, and the strip's spinner stands only beside text (user). The spinners fade with the shared 150 ms transition.

## 8. Undo and redo [TKT-10, TKT-11]

- zustand holds the Recipe; zundo keeps its history. Cmd+Z / Shift+Cmd+Z, plus the toolbar buttons.
- One history per image, capped at 100 steps, cleared when a new image opens.
- One step per committed change: drag end, Enter commit, tool apply, turn/flip, Canvas change, frame change, Manual, Adjust while editing, Revert to Suggestion, a brush stroke (on release), a wand click, Clear touch-ups [TKT-62].
- **Arrow nudges merge** with zundo `pause()`/`resume()`: the first nudge records a normal step, then history pauses; it resumes after 0.5 s without a nudge. Any other action (undo included) resumes first, so only nudges ever merge. (A debounced `handleSet` was rejected: it swallows other changes made within 0.5 s and stores the wrong past state, zundo issue #132.)
- Not undo steps: the Keep text checkbox while Remove background is off, view zoom and pan, picking a pointer tool [TKT-63].

## 9. Save [TKT-1, TKT-9, TKT-10, TKT-11]

### 9.1 Dialog

- Opened by **Save…** (Cmd+S), from the Suggestion as it is or after editing.
- **Two fixed-size cards, WebP and PNG**, side by side. WebP is selected by default. Both are encoded in parallel when the dialog opens; each card shows a spinner in place of its size until known. Switching format never changes the dialog's size. The WebP card shows 'Lossless' or 'Lossy, quality N'.
- **PNG card disabled** when lossless PNG doesn't fit: 'Too large for Telegram (N KB, max 512 KB). Save as WebP.' Lossy WebP always fits, so both cards are never disabled at once.
- Editable **file name**; default `<original name>.webp` / `.png` ('Pasted image' for a paste). The box edits only the name: the extension is shown after it and always follows the chosen card, so WebP data can never be saved as `.png`. [TKT-12]
- **Folder** row with **Choose…** (native folder picker via tauri-plugin-dialog). Starts in the last-used folder; the first time, or when that folder is gone, in the Source Image's folder; in Downloads for a pasted image, or when that folder is gone too. [TKT-36, user]
- **Amber warning** with per-edge counts when content hangs past the Canvas. Warns, never blocks.
- Never overwrites the Source Image: the dialog stays open and says so. Any other file of that name is replaced only after 'Replace the file?'. [TKT-36]
- Everything behind the dialog is out of reach while it is open: no import, no menu command. Cmd+Z means the typing in the name box. [TKT-36]
- The final size in KB is always shown (1 KB is 1000 bytes, as in Finder). The file written is the very one whose size is shown.

### 9.2 Encoding

- **WebP**: libwebp-sys (bundled libwebp 1.6.0) at **method 4**. Lossless first; if over the cap, lossy stepping down from quality 100 until it fits. Every real test meme fit losslessly with about 40% headroom.
- **PNG**: lossless only, `oxipng` straight from the pixels (its own encoder, so `png` is not needed). [TKT-36] No quantiser, no step-down.
- Over the cap even at the lowest WebP quality is unreachable (512×512 at a low quality is far under the cap). A guard still marks that card 'Too large' and disables it, and a worst-case test covers lossy WebP at its lowest quality.
- Transparency channel only when there are transparent pixels (section 2).

## 10. Settings kept between launches [TKT-12]

- Stored with tauri-plugin-store (a JSON file in the app's config folder). No Settings window.
- **Last save folder**: where the Save dialog starts; the folder last saved in.
- **View › Scroll zoom**: Automatic / Manual (section 5.2).
- **View › Snap distance**: 4 / 8 / 12 / 16 px, default 8. Applies to content snaps and Canvas edge-handle snaps.
- Not a setting: the format. WebP is preselected every time.

## 11. Keyboard and accessibility [TKT-12]

| Keys | Action |
|---|---|
| Cmd+O | Open… |
| Cmd+V | Paste (section 4.1) |
| Cmd+S | Save… |
| Cmd+Z / Shift+Cmd+Z | Undo / Redo |
| Cmd+L / Cmd+R | Rotate left / right |
| Arrow / Shift+Arrow | Nudge 1 px / 10 px (merged in undo, section 8) |
| Enter / Esc | Apply / Cancel Crop; Enter commits a number box; Esc also ends Brush or Wand (Move is on) [TKT-63] |
| Space+drag | Pan the view, in every pointer tool [TKT-63] |
| Cmd held | Move, while Brush or Wand is on [TKT-63] |
| Cmd+0 / Cmd+1 / Cmd+= / Cmd+− | View zoom: Fit / 100% / in / out |

- Every shortcut also appears in the app's menus.
- v1 has no single-letter tool keys: in TKT-12 the user chose the Cmd shortcuts above over single-letter keys. This is a v1 fact, not a rule; V2 shortcuts are open (MAP-3). [TKT-63, user]
- Accessibility: keyboard focus and ARIA roles from shadcn/ui (Radix), plus a text label (`aria-label` and tooltip) on every icon-only button (rotate, flip, undo, redo, zoom).

## 12. Platforms and distribution [TKT-5]

- **CI**: `tauri-apps/tauri-action@v1`, matrix mac arm64, mac x64, `ubuntu-22.04`, Windows. Uploads to a draft release. Free on a public repo.
- **macOS**: ad-hoc signed (`signingIdentity: "-"`), not notarised. Tauri signs the Swift sidecar with the same identity and Hardened Runtime. Users click **Open Anyway** once in System Settings › Privacy & Security.
- **Windows**: unsigned NSIS/MSI. Users click **More info › Run anyway** in SmartScreen; Smart App Control may block it.
- **Linux**: AppImage, `.deb`, `.rpm`, all unsigned, from the one Ubuntu job.
- **No paid signing, notarisation or services, ever.** (User rule.)
- The user turns on read/write workflow permissions in GitHub. The builder publishes each draft release by hand.
- **Icon and README** [TKT-12]: the builder makes a placeholder icon (`tauri icon` from a simple SVG; the user may swap it later) and a README with install steps and the per-OS first-open notes.
- **No update check** in v1 (the app is for the user alone). The app makes no network calls except the Apple model download.

## 13. Architecture [TKT-11]

### 13.1 Who owns what

- **Webview (React)** owns the **Recipe**: Orientation, Crop, tools on (with Remove background's recorded Keep text and Edge, and Enhance's factor: 'suggested' or the one picked), frame, Canvas, Placement. Stored in zustand; history in zundo.
- **Rust core** owns the pixels: the decoded Source Image, a cache of each stage's result, the Suggestion (returned as a Recipe) and every encode.
- The Recipe type is defined in Rust; its TypeScript type is generated with **ts-rs**.

### 13.2 Pipeline (stage order)

decode → EXIF → sRGB → pick frame → Orientation → Crop, or else Trim → Enhance → Remove background → wand clicks → Edge → brush strokes → Trim again → resize to drawn size → place on Canvas → encode

- Each stage's result is cached; a Recipe change re-runs only the stages after the first one it touches.
- Touch-ups (6.10) sit around Edge so that Edge cleans Vision's border and the wand's areas but never a brush stroke. [TKT-62, user]
- The order stays because an Enhance re-run after a Crop change measured 0.1–0.3 s (the threshold for revisiting was 2 s). [TKT-8]

### 13.3 Preview equals export

- **Only Rust resizes** (fast_image_resize, Lanczos3, alpha-aware). Konva only places pixels.
- Konva draws Rust's bitmap at whole-pixel positions with image smoothing off. Export composes the same bitmap at the same offset with the same Rust function. So at 100% view zoom the preview is the export.
- Moving the content never needs Rust.

### 13.4 Transport

- Raw RGBA over Tauri's binary IPC response (`tauri::ipc::Response`), put into `ImageData` on a canvas for Konva. No PNG round trip.

### 13.5 Threading

- **One background worker** runs every Rust job: renders, tool runs, the pixels for Save. It has a **latest-request-only slot** for renders, so the UI never freezes and stale work never runs. Jobs that must not be lost (imports, later saves) wait in a queue of their own that goes first. [TKT-23] Single-threaded, so the cache needs no locks.
- Why one worker: tools sit before resize in the pipeline, so a second render worker would either wait anyway or show un-enhanced pixels and then re-render (a visible double change).
- The Save dialog's two encodes run in parallel: the worker makes the pixels, then each format is encoded on a thread of its own, so the worker stays free. [TKT-36]
- The Enhance model download runs as its own helper process with streamed progress, never on the worker.
- Opening another image stops the helper process the worker is waiting for, and no other starts until the worker gets to the import. So a tool on the old image never holds the new one up. `caps` and the download are never stopped. [TKT-41, user]

## 14. macOS helper and the helper contract [TKT-4, TKT-8, TKT-11]

### 14.1 Build and ship

- One small Swift command-line tool, `sticker-helper`, built with the Command Line Tools (`swiftc -target …-apple-macos14`), universal via `lipo`.
- Shipped as a Tauri sidecar listed **only** in `tauri.macos.conf.json` (`externalBin`; keep it out of the base config, because arrays are replaced, not merged). Windows and Linux builds need no binary.
- Called from Rust with `app.shell().sidecar("sticker-helper")` (tauri-plugin-shell). Calls from Rust need no shell capability.
- Uses only system frameworks: Vision, VideoToolbox, Core Image.

### 14.2 Contract (documented in the repo so a Windows or Linux helper can be added)

- Images go in and out as **RGBA PNG temp files**: `--in <path> --out <path>`. Never image bytes over stdout (the shell plugin's `output()` inserts newline bytes).
- The helper prints **one JSON object on stdout**. Stderr is ignored (Apple frameworks log noise there).
- Commands:
  - `caps` → e.g. `{"macos":"27.3","subjectLift":true,"enhance":{"supported":true,"scaleFactors":[4],"maxInput":1920,"model":"ready","percent":1.0}}`. Run at startup; drives the button states.
  - `remove-background --in --out [--keep-text]` → mask applied, alpha kept; 'no subject found' is a normal JSON result, not an error.
  - `enhance --in --out --factor 2|4|8|16` → built from 4× passes as in section 6.8, with the transparency fix and the blank-output check; rejects input over 1920 px, or a factor its input is too large for, with a clear error.
  - `enhance-download` → spawned (not `output()`); streams JSON Lines `{"progress":0.42}` about every 250 ms, then `{"done":true}`; on failure `{"error":"…","code":N}` and a non-zero exit.
- The app kills a command at work when another image is opened (13.5).
- Another OS adds a helper by implementing this contract and listing it in that OS's Tauri config.

## 15. Libraries

All in `LIBRARIES.md`. All permissive; the repo stays MIT. Add any new library there the moment it is chosen.

## 16. Bespoke code

Standing rule: existing libraries first. Each piece below exists because no maintained library does it; each is glue between libraries or Apple APIs.

| Piece | Lines (est.) | Why no library | Ticket |
|---|---|---|---|
| Modifier-gated snapping with guide lines (Shift / Alt / Shift+Alt, Canvas edge-handle snap) | ~80 | Fabric's guidelines are object-to-object and always on; Moveable unmaintained since 2023; Konva's demo has no licence | TKT-2 |
| Pixel rounding, arrow nudges, opposite-edge anchoring | ~30 | A few lines of glue each on Konva | TKT-2 |
| One grid of whole Canvas pixels for cut-outs, Crops and Trim boxes (TypeScript and Rust) | ~80 | App-specific geometry; both sides must round alike | TKT-41 |
| Render worker with latest-request slot | ~25 | App-specific job queue | TKT-11 |
| Per-stage pixel cache | ~40 | App-specific pipeline | TKT-11 |
| Resize / place / compose glue | ~40 | Joins fast_image_resize to the Canvas model | TKT-11 |
| RGBA over IPC | ~30 | Tauri gives the transport; this is the two ends | TKT-11 |
| WebP step-down + PNG 'Too large' guard | ~20 | No crate does "smallest quality that fits N bytes" | TKT-3, TKT-11 |
| CMYK embedded-profile path (JPEG and TIFF) | ~55 | `image` ignores CMYK profiles; joins zune-jpeg and tiff to moxcms | TKT-11, TKT-23 |
| Clipboard commands | ~35 | clipboard-rs is the library; this is the Cmd+V order | TKT-10, TKT-11 |
| Nudge pause/resume | ~15 | zundo provides pause/resume; this times it | TKT-11 |
| Caps-driven button states | ~20 | App-specific | TKT-11 |
| Trim | ~15 | No maintained crate trims transparent edges only | TKT-3 |
| Crop/Placement remap on turn/flip | ~40 | App-specific geometry | TKT-10 |
| Wrong-extension check | ~10 | Compare sniffed format to extension | TKT-10 |
| Fixed-height notice strip | ~30 | UI glue | TKT-10 |
| Pointer tools: which is on, cursors, Cmd for Move, Space+drag pan, hidden edge handles, settings strip contents | ~70 (estimate) | Konva gives the pointer events and cursors; which press does what is app-specific | TKT-63 |
| Frame switching that keeps edits | ~25 | App-specific | TKT-10 |
| Swift helper (Vision, VideoToolbox, Core Image glue, incl. transparency divide, text boxes, blank check, download, asking again with a margin and for parts) | ~355 | Existing wrappers (bgbgone, apple-vision) lack Enhance or need macOS 26 | TKT-4, TKT-8 |
| Drawn symbols in `icons.ts` (Fit, Fill, side width/height, actual size), on Lucide's `createLucideIcon` | ~35 | Lucide has none of them, and the user preferred the drawn lock-button symbol to Tabler's | TKT-54, TKT-55 |
| View zoom and pan (range, shortcuts, readout, Manual mode, wheel-number guess) | ~70 | Konva gives stage scale and position; the rules are app-specific | TKT-12 |
| macOS scroll-phase monitor and forwarding | ~60 | No crate or JS library tells a wheel mouse from a trackpad; WebKit hides the phase. objc2-app-kit gives the bindings | TKT-12 |
| Enhance factors: suggested factor, enable rules, sticky pick, auto-off on Crop, Enhance + Fit | ~35 | App-specific | TKT-12 |
| Edge (erode + soften alpha) | ~20 | imageproc does the erode and blur; this wires it into the pipeline | TKT-12 |
| Touch-up positions between the Canvas and the Source Image before Orientation (inverse Placement, Enhance, Crop, Orientation, and back) | ~40 | App-specific geometry, next to the Crop/Placement remap | TKT-62 |
| Touch-up stages: replay in order around Edge, cache keys, erase and restore combined with the alpha | ~60 | App-specific pipeline; imageproc and the drawing library do the pixels | TKT-62 |
| Wand outline: trace the area, store it in Source Image pixels, fill it back at any resolution | ~30 | imageproc traces contours; filling an antialiased outline is a library call (TKT-73: tiny-skia), chosen when building | TKT-62 |
| Settings in the View menu | ~20 | tauri-plugin-store stores them; this is the menu wiring | TKT-12 |
| Writing the file: original image and existing files protected, name checked | ~35 | same-file (library) tells whether two paths are one file, tempfile (library) replaces a file by writing beside it and renaming; this is the order of the checks | TKT-36 |
| Holding the dialog's two encoded files, so that what is shown is what is written | ~40 | App-specific | TKT-36 |
| Running a tool before its change is committed, with the cache of results and dropping a discarded run (`store.ts`, `geometry.ts`) | ~65 | App-specific: ties zustand and zundo's history to the helper's answers | TKT-41 |
| Helper process and temp-file glue, stopping it included (`tools.rs`) | ~200 | tauri-plugin-shell finds the sidecar and tempfile (library) makes the folder; this is the contract's app end. The plugin's own `output()` can't be stopped | TKT-41 |
| Swift build step (`build.rs`) | ~35 | Tauri bundles a sidecar but builds none; this runs `swiftc` and `lipo` | TKT-41 |
| Late slider (`Inspector.tsx`) | ~10 | Base UI's slider gives the two events; this holds the thumb's value until the tool has run | TKT-41 |
| Rule-check tests (Suggestion → encode → decode → check) | tests | No crate knows Telegram's rules | TKT-12 |

## 17. Testing

- **Test set**: `.scratch/sticker-editor/test-set/` (images gitignored, local to the user's Mac; `README.md` maps each file to its case; `make_test_set.py` rebuilds `derived/`). 4 real memes plus 14 derived cases: tiny, huge, very wide, very tall, transparent edges, white border, .jfif, EXIF orientation 6, profile-less CMYK, CMYK with an embedded FOGRA39L profile (JPEG and TIFF), Display P3, animated GIF, animated WebP. [TKT-6]
- **Worst-case test**: lossy WebP at its lowest quality on a worst-case image stays under the cap. [TKT-10, TKT-11]
- **Bot-test files**: `.scratch/sticker-editor/bot-test/` (TKT-7) show what the live bot accepted.
- **Telegram rule tests** (Rust): every test-set image goes through Suggestion, encode (WebP and PNG, Sticker and Pack Icon), then decode, and the test checks exact dimensions, format, byte cap and no animation. The rules hold by construction, so these tests catch only our own bugs (a rounding slip giving 511×512, a byte count taken too early, an animated-WebP header). There is no in-app check at save time. [TKT-12]
- **Hardware checks before release**: a Logitech MX with smooth scrolling zooms in Automatic mode (5.2); two chained Enhance passes look right (6.8; done in TKT-13 on the user's Mac, 2026-12-21).

## 18. Out of scope

- Animated or video stickers (.TGS, .WEBM). Output is static only.
- Uploading to Telegram from the app. The user uploads through @stickers by hand.
- Remove background and Enhance on Windows and Linux. The buttons show, disabled, and the helper contract is documented for anyone who wants to add them.
- Paid signing, notarisation or any paid service.
- Pasting an image link (downloading an image from a copied URL): a malicious link pasted into the app is a risk the user doesn't want. [TKT-61, user]
- Saving a Pack Icon from the same edit: the Sticker / Pack Icon switch already does this, and a pack has one icon. [TKT-61]
- A drop shadow; Glow replaces it. [TKT-61, user]
- Enlarging part of the image (e.g. a small caption): done in Preview before the meme reaches the app. [TKT-61, user]

## 19. V2 Parking Lot

Empty. Planning for V2 (map MAP-3, sorting in TKT-61) placed every idea: V2 work is the map's tickets, which write their decisions into this spec in place; later ideas are in section 20; dropped ones in section 18.

## 20. V3 Parking Lot

Recorded, not designed. [TKT-61, user]

- Batch editing.
- Free-angle rotation.
- HEIC and AVIF import.
- Apple Intelligence emoji suggestions for each Sticker.
- A unified sticker manager that this tool becomes part of.
- Flatpak packaging.
- Update notice or auto-update (tauri-plugin-updater with a free update-signing key).
- Opening images from Finder: Open With, dropping on the Dock icon.
- Text or a caption added to the sticker.
- An automatic clean-up button for leftover background (removes edge pixels that match the background colour), as an extra to the magic wand.
