# TKT-11 facts (2026-12-20)

Four fact checks run for TKT-11 (Processing architecture). The scratch projects lived in the session scratchpad and may be gone; the numbers below are the record.

## 1. Clipboard: reading Finder file references

- The official `tauri-plugin-clipboard-manager` can't read copied files.
- All community plugins wrap **`clipboard-rs`** (MIT; 0.3.6 released 2026-12-06; about 1.3M crates.io downloads in 90 days; https://github.com/ChurchTao/clipboard-rs). Its API has `has(ContentFormat::Files)`, `get_files()`, `get_image()` (then `.to_png()`) and `get_buffer("public.png")`.
- CrossCopy `tauri-plugin-clipboard` (MIT): last commit 2024-10-16, unmaintained. Issue #55: a copied image file returns its Finder icon.
- `tauri-plugin-clipboard-next` (MIT, 0.2.4, 2026-02): 4 stars. `readImage` writes a PNG to disk instead of returning bytes.
- `tauri-plugin-clipboard-x` (MIT, 2.0.2, 2026-04; used by EcoPaste): uses clipboard-rs 0.2, which on macOS reads the deprecated `NSFilenamesPboardType`.
- Calling clipboard-rs directly takes about 30–40 lines of Rust in two Tauri commands. It must check for files before images, because Finder also puts the file's icon on the pasteboard. On Linux, `file://` URIs come back percent-encoded, so they need decoding.

## 2. zundo `limit` with a debounced `handleSet`

- `limit` works. It's applied inside the internal `_handleSet` when a step is pushed (zundo v2.3.0 `src/temporal.ts` L61–72), whatever wrapper sits in front of it.
- A trailing-edge debounce stores the wrong past state. zundo captures `pastState` on every `set` (`src/index.ts` L86–102), and a trailing debounce keeps the last call's arguments, so undo takes back only the last nudge. Known issue: https://github.com/charkour/zundo/issues/132
- Fix: a leading-edge debounce, `debounce(fn, 500, { leading: true, trailing: false })`, cancelled on undo and redo. Or keep the first arguments of the burst and fire on the trailing edge. If `diff` is used, recompute the delta against the first past state.
- zundo 2.3.0 declares support for zustand 4.3+ or 5. Undo and redo never go through `handleSet` (issue #71).

## 3. CMYK JPEG decoding

Versions: image 0.25.10, zune-jpeg 0.5.17, moxcms 0.9.3.

- `test-set/derived/cmyk.jpg` has an Adobe APP14 marker (transform 0) and **no ICC profile**. `make_test_set.py` made it with Pillow's naive conversion (C=255−R and so on, K=0).
- `image::open` returns `Rgb8` using a naive formula, so the colours aren't inverted. It matches the RGB original to within 0.34 mean absolute difference, but only because the file was made naively. Through ColorSync's Generic CMYK profile (`sips`), the same file comes out washed out: mean difference 26.5, with blacks lifted to grey.
- **`image` ignores an embedded CMYK profile.** On a profiled CMYK JPEG made with `sips -m "Generic CMYK Profile.icc"`, `image` is off by a mean of 6.9 (up to 49), with a visible blue-purple cast in dark areas.
- zune-jpeg can output CMYK. Inverting it (255−v) and running it through moxcms with the embedded profile matches ColorSync to within a mean of 0.77 (max 5). The inversion is required.
- moxcms has no built-in CMYK profile. Free ones to bundle: colord's FOGRA39L_coated and SWOP (self-declared "free of known copyright restrictions"). Not free to bundle: Adobe's (needs a separate agreement), Ghostscript's (AGPL folder), ECI's (non-free) and Apple's.
- Gap in the test set: no profiled CMYK case. A safe one to add would be made with a colord profile.

## 4. Encoder benchmark (512px longest side, cap 512,000 bytes)

Versions: image-webp 0.2.5, libwebp-sys 0.14.5 (libwebp 1.6.0), png 0.18.1, oxipng 10.2.1 (preset 3), imagequant 4.4.1, color_quant 2.0.0, fast_image_resize 6.2.0. Quality metric: DSSIM (dssim-core 3.5.1; lower is better).

Inputs: the 4 real memes, `derived/huge-5600x7000.jpg` and `derived/transparent-edges.png`, plus three synthetic images (gradient, gradient + noise, pure noise).

- **Every real meme fits losslessly** in both WebP and PNG, with about 40% headroom. Only the synthetic noise images went over.
- **WebP lossless sizes in KB** (image-webp / libwebp): cartoon 151/116, dark-noisy 93/72, black-border 48/39, busy-text 244/208, transparent 89/61.
- **libwebp lossy** is 2–6× smaller than image-webp at equal DSSIM. At q80, image-webp visibly smears grain, shifts tint and stripes gradients; libwebp keeps the grain.
- **libwebp speed** depends on the method:
  - method 6: lossless takes 0.66–3.1 s, and lossy with alpha takes 1.9 s;
  - method 4: lossless takes 17–101 ms, for files only 1–4% larger.
- **image-webp speed**: lossless about 1 ms, lossy 2–25 ms.
- **PNG with oxipng** (KB): cartoon 158, dark-noisy 91, black-border 61, busy-text 295, transparent 96, all under the cap. Quantisation was needed for 0 of 6 real or derived images, and both synthetic cases fit as lossy WebP anyway.
- **imagequant vs color_quant**: about the same bytes. imagequant's DSSIM is 2–7× better. color_quant bands smooth gradients and dropped a faint 1px divider line in the black-border tweet. On busy real photos neither shows damage at 1×.
- Timings per image: png encode 5–27 ms, oxipng 39–199 ms, imagequant 6–49 ms, color_quant 8–34 ms.
