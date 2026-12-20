# TKT-8: Apple Vision and Super Resolution on the meme test set

Run 2026-12-20 on an Apple M6, macOS 27.3 (26C62), Swift 6.4.4 from the Command Line Tools. Probe sources: [tkt-8-probe/](tkt-8-probe/) (`tkt8.swift`, built with `swiftc -O -target arm64-apple-macos14`; `run.py` drives it). Every call ran as its own process, the way the sidecar will. Output images and a viewer: `.scratch/sticker-editor/test-set/tkt8-output/index.html` (gitignored, local only). Raw numbers: `tkt8-output/results.json`.

"Helper estimate" below = load + Super Resolution setup + process + writing the output PNG. It leaves out the Lanczos comparison the probe also made.

## Enhance (VideoToolbox Super Resolution, 4×)

### Quality

- **Apple Super Resolution beats plain Lanczos on memes.** Text edges are crisp and JPEG blocks are cleaned up (busy-text, cartoon at 256 px). On the 40 px cartoon the caption and line art are clearly sharper. Line-art cartoons look fine, with no painterly smearing. **No case for switching to Real-ESRGAN anime.**
- The edge-pixel colour shift seen in the TKT-4 probe did not show up on real images: the mean difference from Lanczos in the outer 8 px ring was no larger than in the interior on every file.

### Alpha (the TKT-4 problem)

- Confirmed: fed straight in, transparency comes back opaque black (`*-sr-naive.png`).
- **Fix that works:** fill the transparent pixels with the colour of the nearest opaque ones (Core Image: blurred premultiplied image, unpremultiplied, three radii), upscale that opaque image, then put the upscaled alpha back with `CIBlendWithMask`. No dark fringe at the edge.
- Two ways to upscale the alpha:
  - **Lanczos alpha** (`CILanczosScaleTransform`): free (no second pass), faithful: a hard pixel staircase stays a staircase.
  - **Super Resolution alpha** (alpha run through the scaler as grey): smooths staircases into a clean curve, with faint semi-transparent streaks along the edge. Costs a second pass, which doubles the time.

### Bug: blank white output for long thin inputs

**[probe]** When the long side is over 1024 px and the short side is 128 px or less, the scaler returns an all-white image with no error, in about 10 ms (120×1025, 120×1100, 128×1100, 1100×120, 1100×128 all blank; 120×1024, 129×1100, 160×1100, 1920×129 fine). Input over 1024 seems to switch to a tiled path (process time jumps from ~90 ms to ~760 ms). The helper must guard this: pad the short side to at least 129 px (clamp-extend), upscale, crop. A blank-output check is a cheap second guard.

### Time (the TKT-11 2 s threshold)

Helper estimate, warm, opaque input:

| Input long side | Time |
|---|---|
| 40–128 px | 0.09–0.12 s |
| 256 px | 0.10–0.20 s (one outlier 0.72 s) |
| 512 px | 0.25–0.28 s |
| 1024–1080 px | 0.72–1.23 s |
| 1280–1580 px | 1.0–1.45 s |

- **First run after boot or install is slower:** the first Enhance of the session took 2.7 s at 1080 px (setup 0.47 s, process 1.9 s).
- **Transparent input** at 1320 px: colour pass 0.94 s, plus 0.91 s more for Super Resolution alpha. At 256 px: 0.18 s plus 0.14 s.
- **Remove background after Enhance** (the pipeline order): Vision on the 4× output (4096–4320 px) took 0.6–1.1 s, mostly writing the large PNG.
- **Writing big PNGs is a real share of the time:** 0.26–0.5 s for a 4320 px output. An uncompressed temp format would cut that (spec detail).
- Input over 1920 px is refused by the scaler, as the header says (huge-5600x7000).

So: Enhance stays under 2 s for every warm run up to about 1600 px. It only gets near or over 2 s on a cold first run at about 1000 px or larger, or on large transparent input with Super Resolution alpha.

### Model download

Not testable here: the model was already `Ready` (status 2, 100%) at every size from 8×8 to 1920×1920. It is the MobileAsset `com.apple.videoeffect.ISR` (`isrnet_4x.mlmodelc`, asset version 1.0.0.11.6435), 66 MB on disk in `/System/Library/AssetsV2/com_apple_MobileAsset_VideoEffect`. It sits under SIP, so it can't be removed to test a fresh download. The download path stays untested; the spec must handle its failure states (TKT-4 §5).

Also in the SDK: `VTLowLatencySuperResolutionScaler` (macOS 26+, scale factors per size, macOS 27 adds max dimension and pixel-count queries). Not tested; it is aimed at live video.

## Remove background (Vision subject lifting)

### Quality

- **Subject choice is right on photos and cartoons** (the man in dark-photo, the figure in busy-text, the cartoon face). Edges are clean and tight on the cartoon and soft but fine on the noisy photo.
- **It drops captions.** Text is not a "subject": the cartoon loses "I am normal and I can be trusted with beer"; dark-photo keeps only the part of the caption box that overlaps the man; busy-text keeps text only where it overlaps the figure, cutting words in half. For memes this is the main problem.
- **Fix tried:** add every line found by Vision text recognition (`VNRecognizeTextRequest`, box padded by 25% of line height) to the mask. Captions survive whole on all three memes. Costs:
  - `.fast` recognition missed words on the cartoon ("I", "and I").
  - `.accurate` found every line. Its **very first run on this Mac took 30.6 s** (one-time model load); every later run, in new processes too, took 0.13–0.16 s.
  - The text keeps its original background as a rectangle (white label on the cartoon, black box on dark-photo, photo pixels behind letters on busy-text).
- **Screenshot memes have no subject:** the tweet screenshot gave "no subject found" at 1080 px, and found the two round avatars at 4320 px. Remove background is not useful there; the app needs a "No subject found" notice.

### Several subjects

Only the tweet screenshot (and the GIF made from it) gave more than one instance (the two avatars). Each real meme gave exactly one. A subject picker has no case in the test set.

### Time

0.10–0.23 s per call at up to 1580 px (Vision itself about 70 ms), 1.15 s at 5600×7000 (mostly the PNG write). Subject plus `.accurate` text: 0.13–0.16 s warm.

### Colour and format cases

CMYK, Display P3, EXIF orientation 6, `.jfif`, GIF and WebP (first frame) all loaded through Core Image and processed without errors. Orientation was applied (`applyOrientationProperty`), though in the app Rust sends upright sRGB pixels anyway.

## Edge fix for transparent input: three options compared

Tested after the first write-up, because the colour fill above is about 25 lines. Inputs: the transparent test image (white circle), a 128 px cartoon cutout, and two synthetic 256 px circles (dark #28282E and red #D03030, made by `circle.swift`). Each one was enhanced 4×, fitted to 512 px with Lanczos (as export does) and shown on flat approximations of Telegram backgrounds (#0E1621, #000000, #FFFFFF, #C8D8B0) by `compose.swift`. Page: `test-set/tkt8-output/edges/index.html`.

- **A, colour fill:** as above.
- **B, divide:** upscale the colour with transparent pixels left black, upscale alpha with Lanczos, divide the colour by the upscaled alpha (`CIDivideBlendMode`, alpha clamped to at least 1/255, result clamped and cropped to a finite extent), then put the alpha back. About 5 lines.
- **C, no fix:** upscale over black, put the alpha back.

Mean brightness of the semi-transparent edge pixels, unpremultiplied (`edge.swift`; closer to the original is better):

| Input | Original | A | B | C |
|---|---|---|---|---|
| White circle | 151 | 155 | 134 | 115 |
| Cartoon cutout | 150 | 160 | 153 | 131 |
| Dark circle | 28 | 31 | 25 | 20 |
| Red circle | 67 | 73 | 62 | 51 |

C always darkens the edge (a thin dark rim, visible on the red circle on dark backgrounds and as a grey hairline on white). A brightens it slightly. B is closest on 3 of 4. On dark backgrounds A and B look the same.

## Decisions (user, 2026-12-20)

- Enhance stays on Apple Super Resolution; Real-ESRGAN is dropped.
- Alpha is upscaled with Lanczos; transparent edges use **B, divide**.
- Enhance is enabled only when the content is drawn larger than its own pixels (Scale over 100%), so its input is at most 512 px. The thin-image blank-output bug can't occur; no padding and no dialog. A blank-output check reports "Enhance failed" and leaves the image at 100%.
- Remove background keeps text lines by default (subject mask plus `.accurate` text-line boxes). A "Keep text" checkbox, checked by default, controls it. Toggling it does not re-run anything and is not an undo step; each Remove background step records the value it ran with, and Crop-triggered re-runs use that value. First-ever run shows "Preparing text recognition (first time only)".
- No subject picker in v1 (all subjects kept); the picker goes to the V2 Parking Lot. "No subject found" is shown as a notice.
