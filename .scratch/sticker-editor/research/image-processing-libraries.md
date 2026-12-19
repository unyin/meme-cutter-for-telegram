# Image decode, processing and encode libraries

Research for ticket `03-image-processing-libraries`. Checked 2026-12-19 against crates.io, docs.rs, npm, the libraries' GitHub repos and their source. Vocabulary follows `GLOSSARY.md`.

"Last release" is the newest version on crates.io or npm on 2026-12-19. "Last push" is the GitHub `pushed_at` date. Licenses are copied exactly from each package's manifest (`Cargo.toml` `license` field on crates.io, or npm `license`). GitHub's detected license is noted where it differs.

## Recommendation

| Step | Library | Runs in | License |
|---|---|---|---|
| Decode JPG/JFIF/PNG/WebP/GIF, frame access, EXIF orientation | `image` 0.25 (uses `zune-jpeg`, `png`, `gif`, `image-webp`) | Rust core | MIT OR Apache-2.0 (zune-jpeg: MIT OR Apache-2.0 OR Zlib) |
| Colour profiles (ICC, CMYK JPEG, Display P3) to sRGB | `moxcms` (already a required dependency of `image`) | Rust core | BSD-3-Clause OR Apache-2.0 |
| Trim | **Bespoke** (~15 lines over the RGBA buffer). No maintained library does exactly this. | Rust core | n/a |
| Resize (Lanczos3, alpha-aware) | `fast_image_resize` | Rust core | MIT OR Apache-2.0 |
| WebP encode (lossless and lossy, with alpha) | `image-webp` used directly; `libwebp-sys` (bundled libwebp 1.6.0) as the fallback | Rust core | image-webp: MIT OR Apache-2.0. libwebp-sys: MIT; libwebp: BSD-3-Clause |
| Byte-limit step-down loop | **Bespoke glue** (a loop over quality values that checks the byte count) | Rust core | n/a |
| PNG encode with alpha + lossless shrink | `png` (via `image`) then `oxipng` | Rust core | png: MIT OR Apache-2.0. oxipng: MIT (pulls `libdeflater`: Apache-2.0) |
| PNG palette quantisation | `imagequant` (libimagequant v4) | Rust core | **GPL-3.0-or-later** (commercial license also sold) |
| Permissive quantiser alternative | `color_quant` (NeuQuant, RGBA) | Rust core | MIT |

**Where it runs: everything in the Rust core.** The webview only draws the editing preview. Reasons:

1. Tauri 2 uses three different engines: WKWebView on macOS, WebView2 (Chromium) on Windows, webkit2gtk on Linux ([Tauri webview versions](https://v2.tauri.app/reference/webview-versions/)). Browser-native image paths behave differently across them. For example, Safari/WebKit cannot encode WebP through `canvas.toBlob()` or `toDataURL()` (MDN browser-compat-data: `type_parameter_webp` has `"safari": {"version_added": false}`; Chrome since 50) ([BCD HTMLCanvasElement.json](https://github.com/mdn/browser-compat-data/blob/main/api/HTMLCanvasElement.json)).
2. Every recommended crate is native Rust, or C built by `cc`, so one code path produces identical bytes on all three OSes.
3. The WASM route exists but adds nothing: jSquash wraps the same libwebp and oxipng in WASM (see below), and `fast_image_resize` has a Wasm32 SIMD128 path ([README](https://github.com/Cykooz/fast_image_resize)). It would only matter if processing had to move into the webview. Ticket 11 (processing architecture) owns that decision.

### Two findings that affect other tickets

- **libwebp drops the alpha channel when every pixel is opaque.** In libwebp 1.6.0, lossy encoding sets `enc->has_alpha = WebPPictureHasTransparency(enc->pic)` ([alpha_enc.c L401](https://github.com/webmproject/libwebp/blob/v1.6.0/src/enc/alpha_enc.c#L401)). Lossless does the same: `has_alpha = WebPPictureHasTransparency(picture)` is written into the VP8L header ([vp8l_enc.c L1897](https://github.com/webmproject/libwebp/blob/v1.6.0/src/enc/vp8l_enc.c#L1897)). No `WebPConfig` field overrides this ([encode.h](https://github.com/webmproject/libwebp/blob/main/src/webp/encode.h)). Most memes are opaque JPEGs, so libwebp output would usually have **no** alpha. That breaks the decided rule "every export keeps a transparency channel, even when fully opaque". `image-webp` sets the alpha flag from the colour type, not the pixels: RGBA input always gets VP8X flag bit 4 and the VP8L "alpha used" bit ([image-webp 0.2.5 `encoder.rs`](https://github.com/image-rs/image-webp/blob/main/src/encoder.rs), `if color.has_alpha() { flags |= 1 << 4; }`; `lossless/encoder/mod.rs` L181 `w.write_bits(u64::from(is_alpha), 1)?; // alpha used`). This is the main reason `image-webp` is the primary WebP encoder. If ticket 07 (live bot test) shows the bot accepts opaque WebP without alpha, libwebp becomes the better choice because it compresses better.
- **oxipng strips alpha from opaque PNGs by default.** `color_type_reduction` defaults to `true` ([oxipng Options](https://docs.rs/oxipng/10.2.1/oxipng/struct.Options.html)). It must be set to `false` for the RGBA pass to keep the rule.

## Step by step

### Decode

**`image` 0.25.10**: MIT OR Apache-2.0. Last release 2026-03-10, last push 2026-11-11, not archived. About 110M recent downloads ([crates.io](https://crates.io/crates/image), [repo](https://github.com/image-rs/image)). GitHub shows "Apache-2.0" because it detects only one of the two license files; the repo has both `LICENSE-APACHE` and `LICENSE-MIT`.
- Formats: the default feature set includes GIF, JPEG, PNG and WebP. The README recommends `default-features = false` plus only the formats you need. That keeps AVIF/`ravif` and the rest out of the dependency tree, and out of `LIBRARIES.md` ([README feature flags](https://github.com/image-rs/image/blob/v0.25.10/README.md)).
- `.jfif` and wrong extensions: `ImageReader::with_guessed_format()` detects the format from the file's bytes ([README](https://github.com/image-rs/image/blob/v0.25.10/README.md)).
- JPEG is decoded by `zune-jpeg` (since 0.25.0, "Switched to zune-jpeg for JPEG decoding") ([CHANGES.md](https://github.com/image-rs/image/blob/main/CHANGES.md)).
- EXIF orientation: `ImageDecoder::orientation()` and `DynamicImage::apply_orientation()` (added in 0.25.4) ([CHANGES.md](https://github.com/image-rs/image/blob/main/CHANGES.md); [docs.rs DynamicImage](https://docs.rs/image/0.25.10/image/enum.DynamicImage.html)). JPEG and WebP decoders read orientation from EXIF ([jpeg decoder.rs](https://github.com/image-rs/image/blob/v0.25.10/src/codecs/jpeg/decoder.rs), [webp decoder.rs](https://github.com/image-rs/image/blob/v0.25.10/src/codecs/webp/decoder.rs)). No separate EXIF crate is needed; `kamadak-exif` (BSD-2-Clause) would only be needed for other EXIF fields.
- Frame access: `AnimationDecoder::into_frames()` is implemented for `GifDecoder` ([gif.rs L426](https://github.com/image-rs/image/blob/v0.25.10/src/codecs/gif.rs)), `WebPDecoder` (with `has_animation()`) ([webp decoder.rs](https://github.com/image-rs/image/blob/v0.25.10/src/codecs/webp/decoder.rs)) and APNG via `ApngDecoder` ([png.rs](https://github.com/image-rs/image/blob/v0.25.10/src/codecs/png.rs)). The GIF iterator composites each frame onto the previous one according to its disposal method (`blend_and_dispose_pixel`), so every frame comes out as a full RGBA image ([gif.rs](https://github.com/image-rs/image/blob/v0.25.10/src/codecs/gif.rs)).
- The 5120px rejection can be enforced while decoding with `image::Limits` (`max_image_width`, `max_image_height`, `max_alloc`) ([docs.rs Limits](https://docs.rs/image/0.25.10/image/struct.Limits.html)).
- Sub-crates (all MIT OR Apache-2.0 unless noted, from crates.io): `png` 0.18.1 (2026-02-14), `gif` 0.14.2 (2026-04-09), `image-webp` 0.2.5 (2026-12-02), `zune-jpeg` 0.5.17 (2026-12-16, **MIT OR Apache-2.0 OR Zlib**).
- The image-webp decoder "supports all WebP format features including both lossless and lossy compression, alpha channel, and animation" ([README](https://github.com/image-rs/image-webp)).

Alternative: `libvips` bindings (crate MIT; libvips LGPL-2.1, last push 2026-12-18) ([crates.io](https://crates.io/crates/libvips), [libvips](https://github.com/libvips/libvips)). It covers every step, but it is a large native dependency that would need bundling on all three OSes. Not recommended.

### Colour profiles to sRGB

`image` alone is not enough. Its colour support is CICP-based: `apply_color_space` and `convert_color_space` need a target with "full range and an `Identity` matrix", and the docs don't mention converting arbitrary ICC profiles ([docs.rs DynamicImage](https://docs.rs/image/0.25.10/image/enum.DynamicImage.html)). The changelog says support "is limited for now and will be gradually expanded" ([CHANGES.md, 0.25.7](https://github.com/image-rs/image/blob/main/CHANGES.md)). Decoders do expose the embedded profile through `icc_profile()` for JPEG, PNG, WebP and GIF (source files above; GIF since 0.25.9).

**`moxcms` 0.9.3**: BSD-3-Clause OR Apache-2.0. Last release 2026-12-11, last push 2026-12-15. About 95M recent downloads, because `image` 0.25.10 depends on it non-optionally (`moxcms ^0.8.0`, from crates.io's dependency list) ([crates.io](https://crates.io/crates/moxcms), [repo](https://github.com/awxkee/moxcms)). Pure Rust. "Supports CMYK⬌RGBX, RGBX⬌RGBX ... any 3/4 color profiles to RGB". Its README example converts a Display P3 JPEG to sRGB using `decoder.icc_profile()` from `image` ([README](https://github.com/awxkee/moxcms/blob/master/README.md)).

- **Display P3 / any RGB ICC**: read `icc_profile()`, then `ColorProfile::new_from_slice(&icc)` and `create_transform_8bit(&ColorProfile::new_srgb(), Layout::Rgba8, …)`.
- **CMYK JPEG caveat**: `image`'s JPEG wrapper asks zune-jpeg to output RGB for any non-RGB/Luma source ("the rest is not supported by `image` so it will be converted to RGB during decoding") ([jpeg decoder.rs L198-205](https://github.com/image-rs/image/blob/v0.25.10/src/codecs/jpeg/decoder.rs)). That conversion is naive and ignores the profile. For colour-correct CMYK, call `zune-jpeg` directly with `jpeg_set_out_colorspace(ColorSpace::CMYK)`, then convert with moxcms and the embedded profile. zune-jpeg tells CMYK from YCCK using the Adobe APP14 marker ([zune-jpeg decoder.rs L3023-3038](https://github.com/etemesi254/zune-image/blob/dev/crates/zune-jpeg/src/decoder.rs)). Unverified: how Adobe "inverted" CMYK values interact with moxcms. The CMYK sample in ticket 06's test set should cover it.

Alternatives: `lcms2` 6.3.0 (MIT, binding to Little CMS, which is also MIT; both pushed Nov–Dec 2026) ([crates.io](https://crates.io/crates/lcms2), [Little-CMS](https://github.com/mm2/Little-CMS)). It is the reference CMS but needs a C build. `qcms` 0.3.0 (MIT; last release 2024-01-09, last push 2025-03-05; GitHub detects no license) ([crates.io](https://crates.io/crates/qcms)) is less active.

### Trim

No maintained library does exactly "remove fully transparent edges, never coloured pixels":
- `image` has `crop`/`crop_imm` but no bounding-box search ([docs.rs](https://docs.rs/image/0.25.10/image/enum.DynamicImage.html)).
- libvips `find_trim` "flattens any alpha", median-filters, and thresholds against a background colour (default threshold 10). It is built for noisy photos, not exact alpha bounds ([find_trim.c](https://github.com/libvips/libvips/blob/master/libvips/arithmetic/find_trim.c)). It also brings libvips (LGPL-2.1).
- crates.io searches ("trim transparent", "autocrop", "bounding box alpha") only found `autocrop` 0.1.1 (MIT, created 2026-09-05, ~300 downloads, screenshot/letterbox detection by colour) and `remove-bg-alpha-bounds` 0.1.0 (MIT, 12 downloads, no repository). Neither is mature enough to depend on.

**Recommendation: bespoke.** Scan the RGBA buffer for the first and last row and column with any `alpha > 0`, then call `image`'s `crop_imm`. About 15 lines. The spec should name and justify it under the standing rule.

### Resize

**`fast_image_resize` 6.2.0**: MIT OR Apache-2.0 (repo has both `LICENSE-MIT` and `LICENSE-APACHE`; GitHub detects only Apache-2.0). Last release 2026-11-20 ([crates.io](https://crates.io/crates/fast_image_resize), [repo](https://github.com/Cykooz/fast_image_resize)).
- The default algorithm is `Convolution(FilterType::Lanczos3)`. `mul_div_alpha` defaults to `true` ("consideration of the alpha channel when resizing") ([docs.rs ResizeOptions](https://docs.rs/fast_image_resize/6.2.0/fast_image_resize/struct.ResizeOptions.html)). Its RGBA pipeline is "multiply by alpha => resize => divide by alpha", and the README notes "The `image` crate does not support multiplying and dividing by alpha channel" ([README](https://github.com/Cykooz/fast_image_resize)). Without premultiplying, transparent pixels' hidden RGB bleeds into the edges of the content, which matters for transparent memes. That is why this crate beats `image::imageops::resize`.
- Has an `image` feature to accept `DynamicImage` directly. SIMD on Neon, SSE4.1, AVX2 and Wasm32.
- It does not linearise sRGB before resizing (it offers `create_srgb_mapper()` if wanted) ([README](https://github.com/Cykooz/fast_image_resize)).
- Also does plain resizing for the off-macOS "upscale to 52px" path.

Alternatives: `image` `resize`/`resize_exact` with `FilterType::Lanczos3` (no alpha premultiplication) ([docs.rs](https://docs.rs/image/0.25.10/image/enum.DynamicImage.html)). `resize` 0.8.9 (MIT, 2026-02-07) ([crates.io](https://crates.io/crates/resize)). WASM/JS: `pica` 10.0.3 (MIT, npm, 2026-08-15) ([npm](https://www.npmjs.com/package/pica), [repo](https://github.com/nodeca/pica)); `@jsquash/resize` 2.1.1 (Apache-2.0, wraps the Rust `resize` crate) ([jSquash](https://github.com/jamsinclair/jSquash)).

### WebP encode

| Candidate | License | Lossless | Lossy | Alpha on opaque input | Size targeting | Status |
|---|---|---|---|---|---|---|
| `image-webp` 0.2.5 (direct API) | MIT OR Apache-2.0 | yes | yes, `lossy_quality` 0–100 (default 95) | **kept** (follows colour type) | none | Released 2026-12-02. Lossy encoder added 2025-10-19 (PR #161), "relatively basic" |
| `image`'s `WebPEncoder` | MIT OR Apache-2.0 | yes | **no** ("Right now only lossless encoding is supported") | kept | none | — |
| `libwebp-sys` 0.14.5 (libwebp 1.6.0 bundled) | MIT (bindings; **repo has no LICENSE file**); libwebp: BSD-3-Clause + patent grant | yes | yes | **dropped** | `target_size` ("desired", not guaranteed) | Released 2026-11-28 |
| `webp` 0.3.1 (safe wrapper) | MIT OR Apache-2.0 | yes | yes | dropped | via `WebPConfig` | Released 2025-08-29. Pins `libwebp-sys ^0.9.3`, which bundles **libwebp 1.3.1** (before the CVE-2023-4863 fix). **Avoid.** |
| `@jsquash/webp` 1.5.0 (WASM libwebp) | Apache-2.0 | yes | yes | dropped (same libwebp) | — | npm 2025-05-12, repo pushed 2026-01-05 |
| Canvas `toBlob('image/webp')` | — | — | — | — | — | Not supported in Safari/WebKit |

Sources:
- `image-webp`: `EncoderParams { use_predictor_transform, use_lossy, lossy_quality }` and its defaults (crate source `src/lossless/encoder/mod.rs` L121-135, 0.2.5 from crates.io). README: "supports lossy and lossless encoding... doesn't get as good compression ratios as libwebp" ([README](https://github.com/image-rs/image-webp)). Lossy encoder history ([commits](https://github.com/image-rs/image-webp/commits/main/src/lossy/encoder.rs)).
- `image` WebPEncoder doc comment ([encoder.rs](https://github.com/image-rs/image/blob/v0.25.10/src/codecs/webp/encoder.rs)).
- `libwebp-sys`: "the bundled libwebp 1.6.0 is built and linked statically using the cc crate" ([README](https://github.com/NoXF/libwebp-sys)). `license = "MIT"` in Cargo.toml, but the repo root has no LICENSE file (GitHub API returns no license).
- libwebp license ([COPYING](https://github.com/webmproject/libwebp/blob/main/COPYING), [PATENTS](https://github.com/webmproject/libwebp/blob/main/PATENTS)). `target_size`: "if non-zero, set the desired target size in bytes"; `alpha_quality` default 100 = lossless alpha; `exact` keeps RGB under transparent pixels when set ([encode.h](https://github.com/webmproject/libwebp/blob/main/src/webp/encode.h)).
- 1.3.2 "security fix for lossless decoder (CVE-2023-4863)"; 1.6.0 released 2025-06-30 ([NEWS](https://github.com/webmproject/libwebp/blob/main/NEWS)).
- `webp` crate pins libwebp-sys 0.9 (crate `Cargo.toml`); libwebp-sys 0.9.6 bundles `AC_INIT([libwebp], [1.3.1]` (crate `vendor/configure.ac`).
- jSquash ([repo](https://github.com/jamsinclair/jSquash), [npm](https://www.npmjs.com/package/@jsquash/webp)).

**Recommendation: `image-webp`**, called directly because `image`'s wrapper is lossless-only. Reasons: it always signals alpha for RGBA input, it is pure Rust (no C toolchain in CI), and it is already in the tree through `image`. Fallback: `libwebp-sys` 0.14 called directly, not through `webp`. Switch only if ticket 06's meme set shows image-webp's lossy output can't fit 512 KB at acceptable quality, or if ticket 07 shows the bot doesn't need alpha on opaque images.

**Step-down loop (bespoke glue)**: encode lossless; if it's over the limit, encode lossy at descending `lossy_quality` (or binary-search 0–100) until `bytes.len() <= limit`, and report the final KB. image-webp has no size target. libwebp's `target_size` only aims for a size, so even with libwebp the result must be re-checked. A loop of about 10 lines is unavoidable either way.

### PNG encode and quantisation

1. **RGBA PNG**: `image`'s `PngEncoder` (backed by `png` 0.18.1) writes an RGBA8 buffer as colour type 6 (RGBA). The `png` crate also writes indexed images through `set_palette` and `set_trns` ([png 0.18.1 encoder.rs](https://docs.rs/png/0.18.1/png/struct.Encoder.html), crate source L245-251).
2. **Lossless shrink**: **`oxipng` 10.2.1**, MIT. Last release 2026-09-02, last push 2026-12-10. "Can also be used as a library" ([README](https://github.com/oxipng/oxipng), [crates.io](https://crates.io/crates/oxipng)). Recommended library features from the README: `default-features = false` plus `parallel`/`zopfli`. Set `color_type_reduction: false` on the RGBA pass to keep alpha; `optimize_alpha: true` is safe because it only changes fully transparent pixels ([Options](https://docs.rs/oxipng/10.2.1/oxipng/struct.Options.html)). Dependencies to record: `libdeflater` 1.27.1 (**Apache-2.0**, wraps libdeflate) and optionally `zopfli` 0.8.4 (Apache-2.0) (from crates.io).
3. **Palette quantisation if still over the limit**: **`imagequant` 4.4.1**, `license = "GPL-3.0-or-later"` (Cargo.toml). The README says it is dual-licensed: "GPL v3 or later" for free software, or a commercial license from supso.org. GitHub detects NOASSERTION. Last release 2025-07-13, last push 2026-06-21, not archived ([README](https://github.com/ImageOptim/libimagequant), [crates.io](https://crates.io/crates/imagequant)). It "converts RGBA images to palette-based 8-bit indexed images, *including* alpha component", is pure Rust since v4, and has an API for `set_quality(min, target)`, `set_max_colors`, `set_speed` and `set_dithering_level` (crate source `src/attr.rs`, `src/quant.rs`). Write the result with the `png` crate's `set_palette` + `set_trns`. For fully opaque images, writing a `tRNS` chunk with all 255s keeps a transparency chunk present. Then run oxipng with reductions allowed. Stepping `set_quality`/`set_max_colors` down to fit the byte limit is the same bespoke loop as for WebP. **Choosing this switches the repo to GPL-3.0 (per the standing rule) and must be recorded in `LIBRARIES.md`.**

Permissive alternatives:

| Crate | License | Alpha | Notes |
|---|---|---|---|
| `color_quant` 2.0.0 | MIT | yes (`NeuQuant` on RGBA, `color_map_rgba()`, `color_map_alpha()`) | Released 2026-05-09, image-rs org. No dithering. Optional `image` feature ([crates.io](https://crates.io/crates/color_quant), crate source `src/lib.rs`) |
| `exoquant` 0.2.0 | MIT | yes | K-means + Floyd–Steinberg/ordered dithering. Last release 2016-09-04, last push 2022-02-26. Effectively unmaintained ([repo](https://github.com/exoticorn/exoquant-rs)) |
| `quantette` 0.6.0 | MIT OR Apache-2.0 | **no**: no alpha or transparency handling anywhere in the 0.6.0 source | Released 2026-05-15, Oklab k-means/Wu ([repo](https://github.com/IanManske/quantette)). Unsuitable because it would destroy transparency |

The drop-in permissive swap for `imagequant` is `color_quant`. Quality on gradients is lower because it has no dithering.

## WASM / webview candidates (not recommended for the export path)

- `@jsquash/webp` 1.5.0 and `@jsquash/oxipng` 2.3.0: Apache-2.0; WASM builds of libwebp and oxipng from Squoosh ([repo](https://github.com/jamsinclair/jSquash)).
- `wasm-vips` 0.0.20: MIT, wraps libvips (LGPL-2.1). Last push 2026-12-13 ([repo](https://github.com/kleisauke/wasm-vips)). Still 0.0.x.
- `pica` 10.0.3: MIT, resize only ([repo](https://github.com/nodeca/pica)).
- WebCodecs `ImageDecoder` (animated frames in the browser): Chrome 94; Safari only from 27.3 per BCD ([ImageDecoder.json](https://github.com/mdn/browser-compat-data/blob/main/api/ImageDecoder.json)). Too new to rely on in WKWebView or webkit2gtk.
- `imagequant` notes that "Threads in WASM are experimental"; disable the `threads` feature for WASM ([README](https://github.com/ImageOptim/libimagequant)).

## Open points for other tickets

- Ticket 07: does @stickers accept WebP/PNG without alpha? The answer decides between image-webp and libwebp.
- Ticket 06: include a CMYK JPEG (Adobe-inverted), a Display P3 PNG/JPEG, an EXIF-rotated phone photo and an animated WebP/GIF. Use them to verify the moxcms path and the WebP size step-down.
- Ticket 11: confirm that everything stays in the Rust core. The editor preview is drawn by the webview with its own resampling, so it won't match the Lanczos3 export pixel for pixel.
- `LIBRARIES.md` entries this implies: image, zune-jpeg, png, gif, image-webp, moxcms, fast_image_resize, oxipng, libdeflater (+libdeflate), zopfli (optional), imagequant (GPL-3.0-or-later). If the fallback is used: libwebp-sys + libwebp (BSD-3-Clause). Note that the libwebp-sys repo has no LICENSE file.
