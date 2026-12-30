# TKT-74: Libraries for Outline, Glow and the background view

Research for TKT-74 (map MAP-3), feeding TKT-70 (Outline and Glow) and TKT-71 (Telegram chat background view). Checked 2026-12-30 against crates.io, the npm registry, the libraries' source (local cargo registry copies, and the GitHub repos), and the source code of Telegram's own apps. "Last release" is the newest version on crates.io or npm on 2026-12-30.

## Short answer

1. **Outline and Glow need no new Rust dependency.** imageproc 0.27.0 (already used for Edge) has an exact Euclidean distance transform. Outline is that distance turned into a smooth N px band, in about 20 lines of our own code. Glow is the same grown shape blurred: `image::imageops::fast_blur` (already in `image` 0.25.10) runs in constant time, about 21 ms at 2048 px whatever the blur width. The colour layer under the cut-out and the extra margin are glue. **Don't use imageproc's `gaussian_blur_f32` for Glow**: it cuts its kernel off at 2σ, so the halo stops short, and at 2048 px with a wide blur it takes 0.6 s. If the prototype shows `fast_blur`'s box approximation, use **libblur** 0.24.5 (Apache-2.0 OR BSD-3-Clause). It does an exact Gaussian in 4–64 ms on one thread, and its author also maintains moxcms, which the app already uses.
2. **Colour picker: react-colorful 5.9.0** (MIT, no dependencies, about 3 KB gzipped). It came back to life in 2026: six releases since May, the latest on 2026-12-02. It has `onChangeEnd` (one undo step per pick) and ARIA sliders. Put it in a shadcn/ui Popover (Base UI underneath) with a row of preset swatches. Neither shadcn/ui nor Base UI has a colour picker. All the libraries here are permissive; none is GPL.
3. **Telegram's light default** is the same on Desktop, macOS and iOS: a patterned wallpaper over a 4-colour "freeform" gradient **#DBDDBB, #6BA587, #D5D88D, #88B884**. The pattern sits on top at 50% intensity in soft-light mode. **The dark default differs by app**: Telegram for macOS uses a plain **#18222D**; Telegram Desktop's night mode uses a plain **#0E1621**; iOS's Night uses a pattern over a purple gradient. **Flag:** the pattern artwork exists only inside the GPL Telegram apps. Shipping it would switch this repo to GPL. The colours alone are safe. The gradient and the soft-light blend are bespoke code in the webview, about 40 lines.

**Surprise:** the macOS app's source has moved. `github.com/overtake/TelegramSwift` returns 404; telegram.org/apps now links [TelegramMessenger/telegram-macos](https://github.com/TelegramMessenger/telegram-macos).

---

## 1. Outline and Glow in Rust

### What the effects need

- **Outline**: every transparent pixel within N px of the cut-out becomes the outline colour, with an anti-aliased outer edge. The cut-out is then drawn over it.
- **Glow**: the same grown shape, blurred into a halo and not offset, in a colour, with a width (how far it reaches) and a strength (how opaque it is).
- Both reach past the cut-out's bounds. The buffer must grow by the width (plus about 3σ for Glow) before the effect runs. TKT-70 decides how that counts towards the 512 px Canvas, Trim and Scale.

### Candidates

| Crate | Version / released | Licence | Copyleft? | What it gives | Fit |
|---|---|---|---|---|---|
| **imageproc** (in use) | 0.27.0 / 2026-06-02; repo pushed 2026-11-30 | MIT | No | `euclidean_squared_distance_transform` (exact, linear time, f64), `dilate`/`erode` (integer L1/L2/L∞), `grayscale_dilate(Mask)`, `gaussian_blur_f32` | **Outline**: yes. Glow's grow step: yes. Glow's blur: no (see below) |
| **image** (in use) | 0.25.10 / 2026-03-10 | MIT OR Apache-2.0 | No | `imageops::fast_blur` (3-pass box approximation, Kovesi 2010), `imageops::blur` (exact Gaussian, 3σ support), `imageops::overlay` | **Glow's blur**: `fast_blur` |
| **libblur** | 0.24.5 / 2026-12-27 (0.24.3 → 0.24.5 in December); repo pushed 2026-12-27 | Apache-2.0 OR BSD-3-Clause | No | SIMD (NEON/AVX) exact and fixed-point Gaussian, stack blur, box blur, own thread pool; normal deps: `novtb`, `num-complex`, `num-traits`, `rayon` | Fallback if `fast_blur` looks wrong; same author (awxkee) as moxcms |
| zune-imageprocs | 0.5.2 / 2026-12-23 | MIT OR Apache-2.0 OR Zlib | No | Blurs on zune-image's own image type | Would add a second image model; no reason to |
| fastblur | 0.1.1 / 2020-04-09 | MIT | No | Box blur | Unmaintained |
| blurslice | 0.1.0 / 2022-06-26 | MIT | No | Box blur on slices | Unmaintained |
| distance-transform | 0.1.2 / 2018-02-24 | MIT/Apache-2.0 | No | Felzenszwalb distance transform | Unmaintained; imageproc already has the same algorithm |

Sources: crates.io API `https://crates.io/api/v1/crates/<name>` (versions, dates, licences); GitHub API for push dates.

### What imageproc 0.27.0 actually does (source)

- `euclidean_squared_distance_transform(&Image<Luma<u8>>) -> Image<Luma<f64>>`: "Uses the algorithm from [Distance Transforms of Sampled Functions] to achieve time linear in the size of the image". Any non-zero pixel counts as foreground ([`src/distance_transform.rs` L216–224](https://github.com/image-rs/imageproc/blob/v0.27.0/src/distance_transform.rs)). This is what Outline needs: exact distances, so the band's edge can be anti-aliased.
- `dilate(image, Norm::L2, k)` runs the integer distance transform and thresholds it. The docs say these functions "approximate the `L2` norm by taking the ceiling of the true value" ([`distance_transform.rs` L19–23](https://github.com/image-rs/imageproc/blob/v0.27.0/src/distance_transform.rs), [`morphology.rs` L71–80](https://github.com/image-rs/imageproc/blob/v0.27.0/src/morphology.rs)). The result is a hard, slightly polygonal edge, which would need a blur to smooth (the way Edge does it). Fine for Glow's grow step; second best for Outline.
- `gaussian_blur_f32`: `kernel_radius = (2.0 * sigma).ceil()` ([`filter/mod.rs` L133–145](https://github.com/image-rs/imageproc/blob/v0.27.0/src/filter/mod.rs)). The kernel stops at 2σ, where a Gaussian is still at 13.5% of its peak, so a wide glow ends abruptly (measured below). Edge's blur of at most 1.5 px doesn't show this; Glow would.

`image` 0.25.10: `fast_blur` is an "Approximation of Gaussian blur … Source: Kovesi, P.: Fast Almost-Gaussian Filtering … DICTA 2010", with `num_passes = 3` ([`src/imageops/fast_blur.rs` L6–33](https://github.com/image-rs/image/blob/v0.25.10/src/imageops/fast_blur.rs)). `blur` uses a Gaussian filter with `support: 3.0` ([`src/imageops/sample.rs` L1030–1045](https://github.com/image-rs/image/blob/v0.25.10/src/imageops/sample.rs)). Both "assume alpha pre-multiplication"; that doesn't matter here, because only a one-channel mask gets blurred.

### Measured speed

Bench crate at `/private/tmp/claude-501/s/202823141610/scratchpad/glowbench` (throwaway): release build on an Apple M6 (arm64, 12 threads), average of 5 runs. The test shape is a 5-lobed anti-aliased blob with a hole. Widths and σ grow with the image (×1 at 512, ×2 at 1024, ×4 at 2048).

| Operation | 512² | 1024² | 2048² |
|---|---|---|---|
| imageproc `euclidean_squared_distance_transform` | 2.9 ms | 5.8 ms | 31 ms |
| **Outline mask: EDT + smooth band** (bespoke, w = 8/16/32) | 2.8 ms | 7.6 ms | 38 ms |
| imageproc `dilate(L2, k = w)` | 1.8 ms | 5.9 ms | 32 ms |
| imageproc `grayscale_dilate(Mask::disk(w))` | 1.0 ms | 11 ms | 166 ms |
| imageproc `gaussian_blur_f32`, small σ (4/8/16) | 2.2 ms | 15 ms | 138 ms |
| imageproc `gaussian_blur_f32`, large σ (12/24/48) | 5.5 ms | 54 ms | **624 ms** |
| `image::imageops::blur`, large σ | 2.5 ms | 22 ms | 238 ms |
| **`image::imageops::fast_blur`**, large σ | 1.2 ms | 5.0 ms | **21 ms** |
| libblur `gaussian_blur` Exact, large σ, all threads | 0.4 ms | 1.4 ms | 10 ms |
| libblur `gaussian_blur` Exact, σ 48, **one thread** | | | 64 ms |
| libblur `stack_blur`, one thread | | | 1.4 ms |

How close each blur comes to an exact Gaussian (`image::imageops::blur` as reference). The input is a hard-edged 1024 px square at 2048², and "reach" is how far the halo extends past the edge:

| σ | `fast_blur` max diff / reach | imageproc max diff / reach | libblur Exact max diff / reach | stack_blur max diff / reach |
|---|---|---|---|---|
| 4 | 12/255 · 11 px | 7 · 9 px | 1 · 12 px | 9 · 9 px |
| 16 | 6 · 42 px | 10 · **32 px** | 1 · 46 px | 15 · 32 px |
| 48 | 5 · 124 px | 11 · **91 px** | 1 · 136 px | 17 · 92 px |

Reading: `fast_blur` stays within about 2–5% of exact and keeps about 90% of the reach. imageproc's 2σ cut-off loses about a third of the halo. At the sticker's own size (≤ 512 px) every option takes a few ms, so speed only matters if TKT-70 puts the effect before the resize, on a full-size or Enhanced image (Enhance returns several times its input, which can be up to 1920 px).

A sample render of the bespoke Outline (white, w = 16) with a `dilate` + blur Glow at 1024² showed a clean, evenly wide, anti-aliased band, including round the inner hole (`glowbench/sample.png`).

### What stays bespoke (estimate)

| Piece | Lines | Why |
|---|---|---|
| Outline coverage: `clamp(w + 0.5 − distance, 0, 1)` from the EDT of the alpha-≥-128 mask, max'd with the cut-out's own alpha | ~20 | No crate turns a distance field into an anti-aliased stroke |
| Glow: grow (EDT threshold or `dilate`), `fast_blur`, multiply by Strength and clamp | ~15 | Glue over imageproc and image |
| Colour layer under the cut-out (premultiplied "over") | ~15 | `image::imageops::overlay` could do it, but blending in place over the RGBA buffer is shorter and matches `soften_edge`'s style |
| Margin: grow the buffer by w (and about 3σ) and shift the corner | ~15 | App-specific Canvas model (spec 13.2, 13.3) |

Konva's own `shadowBlur` and filters are ruled out: spec 13.3 has Rust make every pixel, so preview equals export.

---

## 2. A colour picker for React

Neither layer the UI is built on has one. Base UI 1.10.0's package has no colour component (its folders are accordion … tooltip, checked in `node_modules/@base-ui/react/`). shadcn/ui's registry (`https://ui.shadcn.com/r/index.json`, 65 items) has none either; it has `popover`, `toggle-group` and `input`, which can host one.

| Package | Version / released | Licence | Size | Maintenance | Accessibility | Fit |
|---|---|---|---|---|---|---|
| **react-colorful** | 5.9.0 / 2026-12-02 (5.6.2, 5.7.0 in May; 5.8.0 Jul; 5.8.1 Sep; 5.8.2 Nov; 5.9.0 Dec) | MIT | README: "Just 3,1 KB gzipped", single `HexColorPicker` 3.4 KB; **0 dependencies** | Revived in 2026 after a gap since 5.6.1; repo pushed 2026-12-23; 3.6k stars, 12 open issues | "Follows the WAI-ARIA guidelines"; 5.8.2 fixed the missing `aria-valuenow` on the saturation area (axe) and arrow keys on the hue slider | **Recommended.** Unstyled enough to sit in a shadcn Popover; `HexColorInput` for typing a hex; `onChangeEnd` (5.7.0) fires "on mouse up, touch end, or arrow key up", so one change = one undo step (spec 8), like the Late slider |
| react-aria-components `ColorPicker` (+ `ColorArea`, `ColorSlider`, `ColorField`, `ColorSwatchPicker`) | 1.23.0 / 2026-12-02 | Apache-2.0 | Large (7.4 MB unpacked; pulls `react-aria`, `react-stately`, `@internationalized/*`) | Adobe, very active | The strongest in this list (Adobe's React Aria) | A second headless system next to Base UI, with its own styling and state model; too heavy for one picker |
| @uiw/react-color (Sketch, Chrome, Wheel, …) | 2.10.18 / 2026-12-30 | MIT | Modular packages; peer `@babel/runtime` | Very active | Not documented | Ships ready-made looks that copy other apps (Sketch, Chrome); clashes with shadcn styling |
| @ark-ui/react `ColorPicker` (zag-js) | 5.40.3 / 2026-12-10 | MIT | 3.3 MB unpacked for the whole kit | Active | Good (state machines with ARIA) | Another headless system next to Base UI |
| react-color | 2.19.3 / 2020-10-28 | MIT | 7 dependencies incl. lodash, tinycolor2 | **Dead** | Weak | No |
| Native `<input type="color">` | WebKit | n/a | 0 | n/a | System panel | On macOS it opens the system colour panel, a separate window outside the app. WebKit had a bug where that panel didn't apply the colour ([WebKit 266930](https://bugs.webkit.org/show_bug.cgi?id=266930), fixed 2025-12-05 as 304030@main). It looks different on each OS, and on Linux it's a GTK dialog that closes when the mouse moves ([WebKit 259613](https://bugs.webkit.org/show_bug.cgi?id=259613)). No `onChangeEnd` |

Sources: npm registry `https://registry.npmjs.org/<name>` (versions, dates, licences, dependencies); [react-colorful README](https://github.com/omgovich/react-colorful) and [CHANGELOG](https://github.com/omgovich/react-colorful/blob/master/CHANGELOG.md); [React Aria ColorPicker](https://react-aria.adobe.com/ColorPicker).

**Suggested shape** (for TKT-70 to settle): a swatch button opens a shadcn `popover` (add it with the shadcn CLI; Base UI Popover underneath) containing a few preset swatches (`toggle-group`), react-colorful's `HexColorPicker`, and its `HexColorInput`. Outline and Glow colours don't need alpha; Glow's Strength slider covers that. The Tauri CSP is `null` (`src-tauri/tauri.conf.json`), so react-colorful's injected `<style>` tag is fine. If a CSP is added later, it has a `setNonce` API (README).

---

## 3. Telegram's default chat background

All figures come from each app's own source at the commit named. Every Telegram client is GPL ([telegram.org/apps](https://telegram.org/apps): Desktop GPL v3; macOS GPL v2; iOS and Android GPL v2 or later). That matters only if we copy code or artwork from them, not colour values.

### Light (the default theme of every client)

| Client | Default light theme | Chat background |
|---|---|---|
| Telegram Desktop ([tdesktop @ 9c7a5c6](https://github.com/telegramdesktop/tdesktop/tree/9c7a5c6e2981217889822d18931b10a25316fadd)) | "Classic" | `WallPaper::ConstructDefault()`: pattern, intensity **50**, colours **(219,221,187) (107,165,135) (213,216,141) (136,184,132)** = #DBDDBB #6BA587 #D5D88D #88B884 ([`data/data_wall_paper.cpp` L701–712](https://github.com/telegramdesktop/tdesktop/blob/9c7a5c6e2981217889822d18931b10a25316fadd/Telegram/SourceFiles/data/data_wall_paper.cpp#L701-L712)) |
| Telegram for macOS ([telegram-macos @ 46a3378](https://github.com/TelegramMessenger/telegram-macos/tree/46a3378ec05122a2adddd6ba32e0419f6c770a26)) | `dayClassic` (`defaultDay = .dayClassic`, `defaultIsDark: false`) | `wallpaper: .builtin` = the bundled `builtin-wallpaper-svg` pattern over the gradient `[0xdbddbb, 0x6ba587, 0xd5d88d, 0x88b884]` ([`ThemeSettings.swift` L1207–1209](https://github.com/TelegramMessenger/telegram-macos/blob/46a3378ec05122a2adddd6ba32e0419f6c770a26/packages/ThemeSettings/Sources/ThemeSettings/ThemeSettings.swift#L1207-L1209), [`ColorPalette.swift` L2288–2293](https://github.com/TelegramMessenger/telegram-macos/blob/46a3378ec05122a2adddd6ba32e0419f6c770a26/packages/ColorPalette/Sources/ColorPalette/ColorPalette.swift#L2288-L2293), [`WallpaperImages.swift` L22–58](https://github.com/TelegramMessenger/telegram-macos/blob/46a3378ec05122a2adddd6ba32e0419f6c770a26/packages/WallpaperMedia/Sources/WallpaperMedia/WallpaperImages.swift#L22-L58)) |
| Telegram iOS ([Telegram-iOS @ 4334a02](https://github.com/TelegramMessenger/Telegram-iOS/tree/4334a025cfdfcbf10ed5d98d5f07914797e7c19f)) | Day Classic | `defaultBuiltinWallpaper(data: .default, colors: defaultBuiltinWallpaperGradientColors)`, intensity 50 by default; colours 0xdbddbb 0x6ba587 0xd5d88d 0x88b884; pattern slug `fqv01SQemVIBAAAApND8LDRUhRU`, file size 183832 ([`DefaultDayPresentationTheme.swift` L1007–1010, L1109–1135, L1338](https://github.com/TelegramMessenger/Telegram-iOS/blob/4334a025cfdfcbf10ed5d98d5f07914797e7c19f/submodules/TelegramPresentationData/Sources/DefaultDayPresentationTheme.swift#L1007-L1010)). Its plain "Day" theme is solid white (`day ? .color(0xffffff)`) |
| Android ([DrKLO/Telegram @ 6121048](https://github.com/DrKLO/Telegram/tree/6121048fa20114a8a44534ffad0758a5587be63d)) | default slug `"d"` | `new MotionBackgroundDrawable(0xffdbddbb, 0xff6ba587, 0xffd5d88d, 0xff88b884, …)` ([`Theme.java` L154, L9395](https://github.com/DrKLO/Telegram/blob/6121048fa20114a8a44534ffad0758a5587be63d/TMessagesProj/src/main/java/org/telegram/ui/ActionBar/Theme.java#L9395)) |

**The pattern is one file.** Desktop's `Telegram/Resources/art/background.tgv` and macOS's `Resources/data/builtin-wallpaper-svg` are byte-identical: 183,832 bytes, SHA-256 `3c5ef666…78b0ab8`, the same size as iOS's `pattern.tgv`. It is a gzipped SVG (Adobe Illustrator export, `viewBox="0 0 1440 2960"`). Telegram's API docs: a pattern is "PNG or TGV (gzipped subset of SVG …)", "completely transparent, except for the pattern itself which should be shades of black". For 3–4 colours, "the fill is made of a freeform gradient". Intensity −100…100: negative "means that the pattern should be inverted" ([core.telegram.org/api/wallpapers](https://core.telegram.org/api/wallpapers)).

**How Desktop draws it** (enough to rebuild without the code):
- Gradient: four colour points at fixed spots on a 64×64 grid with a slight swirl. Each pixel is the colours weighted by `max(0, 0.9 − distance)⁴`. The grid is then scaled smoothly to the window ([lib_ui `ui/image/image_prepare.cpp` L174–305](https://github.com/desktop-app/lib_ui/blob/c027ba17b23ee1a6afcaca11cad61878beab6b3c/ui/image/image_prepare.cpp#L174-L305)).
- Pattern: drawn over the gradient with `CompositionMode_SoftLight` at opacity intensity/100, so 0.5 for the default. A negative intensity instead masks the gradient with the pattern (DestinationIn) and paints black over the rest ([`ui/chat/chat_theme.cpp` L1212–1242](https://github.com/telegramdesktop/tdesktop/blob/9c7a5c6e2981217889822d18931b10a25316fadd/Telegram/SourceFiles/ui/chat/chat_theme.cpp#L1212-L1242)).
- The webview's canvas and Konva both support `globalCompositeOperation = "soft-light"`, so the whole view can be drawn behind the Canvas in the webview, never in the saved file.

### Dark

| Client | Default dark theme | Chat background |
|---|---|---|
| **Telegram for macOS** | `nightAccent` (`defaultDark = .nightAccent`) | `wallpaper: .none`, so plain **`chatBackground: #18222D`** ([`ColorPalette.swift` L2153–2157, L2280](https://github.com/TelegramMessenger/telegram-macos/blob/46a3378ec05122a2adddd6ba32e0419f6c770a26/packages/ColorPalette/Sources/ColorPalette/ColorPalette.swift#L2153-L2157)). Its other dark palette, `darkPalette`, is #292B36 (L2551) |
| **Telegram Desktop**, night-mode switch | `night.tdesktop-theme` (`kNightThemeFile`; shown as "Tinted" in Settings) | The theme's `background.png` is a 1×1 RGBA pixel, **#0E1621**, so plain colour ([`window_theme.cpp` L56, L275–286, L1568](https://github.com/telegramdesktop/tdesktop/blob/9c7a5c6e2981217889822d18931b10a25316fadd/Telegram/SourceFiles/window/themes/window_theme.cpp#L56); decoded from [`Resources/night.tdesktop-theme`](https://github.com/telegramdesktop/tdesktop/blob/9c7a5c6e2981217889822d18931b10a25316fadd/Telegram/Resources/night.tdesktop-theme)). Desktop's "Night" theme (`night-green`) is #18191D; its "Day" theme (`day-blue`) is #74B4E0 |
| Telegram iOS, Night | `defaultDarkPresentationTheme` | Pattern inverted at intensity **−34** over #598BF6 #7A5EEF #D67CFF #F38B58: a dark screen with the pattern lit in a purple-orange gradient ([`DefaultDarkPresentationTheme.swift` L334–339, L734–737](https://github.com/TelegramMessenger/Telegram-iOS/blob/4334a025cfdfcbf10ed5d98d5f07914797e7c19f/submodules/TelegramPresentationData/Sources/DefaultDarkPresentationTheme.swift#L334-L339)) |
| Telegram iOS, Night Tinted | | Pattern at intensity 50 over #1B2836 #121A22 #1B2836 #121A22 ([`DefaultDarkTintedPresentationTheme.swift` L948](https://github.com/TelegramMessenger/Telegram-iOS/blob/4334a025cfdfcbf10ed5d98d5f07914797e7c19f/submodules/TelegramPresentationData/Sources/DefaultDarkTintedPresentationTheme.swift#L948)) |
| Android | "Dark Blue" / "Night" | Theme files' fallback `chat_wallpaper` #151E27 / #0F0F10; the default accent adds pattern wallpapers per accent ([`Theme.java` L3705–3800, L1514–1525](https://github.com/DrKLO/Telegram/blob/6121048fa20114a8a44534ffad0758a5587be63d/TMessagesProj/src/main/java/org/telegram/ui/ActionBar/Theme.java#L3705)). Not followed further |

The theme preview colours in Desktop's `window_themes_embedded.cpp` (e.g. Night `485761`) are the Settings thumbnails, not chat backgrounds; don't use them.

### What this means for TKT-71

- The user is on a Mac. The two backgrounds that match Telegram for macOS out of the box are **light: the #DBDDBB/#6BA587/#D5D88D/#88B884 freeform gradient** (with or without the pattern) and **dark: plain #18222D**. Desktop's #0E1621 is close to #18222D; offering both adds little.
- **Licence flag (pattern):** the pattern SVG ships only inside GPL-2/GPL-3 apps. Bundling it would switch the repo to GPL (LIBRARIES.md rule) unless Telegram licenses it otherwise. No such licence was found. Ways round it:
  - **(a)** gradient only, no pattern (colours are facts; the gradient code is our own);
  - **(b)** our own subtle doodle pattern;
  - **(c)** take the GPL switch.

  Downloading the pattern from Telegram's servers at run time is not an option: it needs the Telegram API and an account.
- **Bespoke:** the freeform gradient, about 30 lines of TypeScript written from the description above (not copied), drawn once to a small canvas and scaled. The soft-light pattern pass would add about 10 lines. No npm library draws Telegram's 4-point freeform gradient. CSS has no mesh gradients.
