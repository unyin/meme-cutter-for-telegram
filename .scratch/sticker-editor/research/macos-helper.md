# macOS helper for background removal and Enhance

Research for ticket [04 — macOS helper for background removal and Enhance](../issues/04-macos-helper-for-vision-and-enhance.md). Researched 2026-12-19.

**Sources used:** the macOS SDK headers and Swift interfaces that come with the Command Line Tools on this Mac (`/Library/Developer/CommandLineTools/SDKs/MacOSX.sdk`, SDK 27.3). These are the source that Apple's documentation pages are generated from. developer.apple.com pages render with JavaScript and came back empty when fetched, so the headers are quoted instead. Also used: v2.tauri.app, the source code of `tauri-apps/plugins-workspace` and `tauri-apps/tauri`, docs.rs, and GitHub repos with their LICENSE files. Where a fact was settled by a compile-and-run probe on this Mac, it says **[probe]**.

**Probe setup:** macOS 27.3 (build 26C62), Apple Swift 6.4.4 from the Command Line Tools only (no Xcode), Apple Silicon. Probe sources are throwaway files in `/private/tmp/claude-501/s/203135632160/scratchpad/probe/`: `probe.swift`, `sr.swift` and `px.swift`.

---

## Recommendation (short)

1. **One small Swift command-line helper, shipped as a Tauri sidecar.** It handles both features, takes file paths in and out, and prints JSON on stdout. This option needs the least bespoke code and the least `unsafe` code. Swift is the language these APIs are designed for, and the Command Line Tools build it for macOS 14 as a universal binary **[probe]**. Tauri already copies sidecars into the bundle and signs them.
2. **Register the sidecar only in `tauri.macos.conf.json`**, so Windows and Linux builds never need a binary for their own target triple.
3. **Call it from Rust, not from JavaScript.** Then no shell-plugin capability has to be granted to the webview at all.
4. **PNG files on disk in both directions**, never image bytes over stdout. `Command::output()` in the shell plugin changes binary stdout (details in §3).
5. **The helper reports its own capabilities** (`caps` command) so the UI can hide buttons.
6. **Enhance does not keep alpha.** The Super Resolution scaler returns alpha = 1.0 for every pixel **[probe]**. The helper must upscale the alpha channel separately and recombine it (§2.3). This needs to be in the spec.
7. **No existing library is worth adopting as-is.** `bgbgone` (MIT) and `apple-vision` (MIT OR Apache-2.0) both wrap subject lifting, but neither covers Enhance or fits the macOS 14 target and the CLT-only build (§6). The Vision call itself is about 10 lines **[probe]**. The helper is the justified bespoke piece: Apple API glue, which no maintained library provides for both features.

---

## 1. Apple APIs: what they actually are

### 1.1 Vision subject lifting (macOS 14+)

From `Vision.framework/Headers/VNGenerateForegroundInstanceMaskRequest.h` and `VNObservation.h`:

- `VNGenerateForegroundInstanceMaskRequest`: `API_AVAILABLE(macos(14.0), ios(17.0), tvos(17.0))`. *"A request that generates an instance mask of salient objects that can be separated from the background."* Its results are `NSArray<VNInstanceMaskObservation*>`.
- `VNInstanceMaskObservation` (macOS 14.0) has:
  - `allInstances`: *"The IndexSet that encompases all instances except the background"*.
  - `generateMaskedImageOfInstances:fromRequestHandler:croppedToInstancesExtent:error:`: *"High res image with everything but the selected instances removed to transparent black."* `croppedToInstancesExtent` *"Crops the image to the smallest rectangle containg all instances"*. In Swift this is `generateMaskedImage(ofInstances:from:croppedToInstancesExtent:)`.
  - `generateScaledMaskForImageForInstances:fromRequestHandler:error:`: a full-resolution mask.
  - `generateMaskForInstances:error:`: a low-resolution mask, `kCVPixelFormatType_OneComponent32Float`.
- There is also a newer Swift-only API, `GenerateForegroundInstanceMaskRequest` (a struct, in `Vision.swiftmodule/arm64e-apple-macos.swiftinterface` line 1977). The classic `VN…` API is enough and covers macOS 14.

**[probe]** Results on this Mac:
- A 400×300 JPEG (orange disc on a pale background) gave `allInstances = [1]` and a 400×300 `'BGRA'` (`kCVPixelFormatType_32BGRA`) pixel buffer.
- Writing it with `CIContext.writePNGRepresentation(of:to:format:.RGBA8,colorSpace:sRGB)` gave a PNG with `hasAlpha: yes` and 4 samples per pixel. Corner alpha was 0, centre alpha 255, and 96,338 of 120,000 pixels were fully transparent.
- The run took about 0.5 s wall time.
- It needs no Info.plist, bundle ID or entitlements: a bare `swiftc`-built executable works.

### 1.2 VideoToolbox Super Resolution (macOS 26+)

From `VideoToolbox.framework/Headers/VTFrameProcessor_SuperResolutionScaler.h` (all `API_AVAILABLE(macos(26.0), ios(26.0))`). The pipeline types `VTFrameProcessor` and `VTFrameProcessorFrame` are macOS 15.4+ (compiler error text **[probe]**).

- `+isSupported`: *"Reports whether the system supports this processor."*
- `+supportedScaleFactors`: in Swift, `[Int]` (refined in `VideoToolbox.swiftmodule`, line 450). **[probe]** It returns `[4]` on this Mac. A configuration with `scaleFactor: 2` returns `nil` and logs `unsupported scaleFactor`.
- `-initWithFrameWidth:frameHeight:scaleFactor:inputType:usePrecomputedFlow:qualityPrioritization:revision:`: *"Returns `nil` if dimensions are out of range or revision is unsupported."* For `InputTypeImage` the header says *"maximum width is 1920"* and maximum height *"1920 on macOS"*. **[probe]** 1920×1920 gives a non-nil configuration; 1921×100 gives `nil` and logs `Invalid input width`.
- `configurationModelStatus`: `DownloadRequired = 0`, `Downloading = 1`, `Ready = 2`.
- `-downloadConfigurationModelWithCompletionHandler:`. The header says: *"downloads model assets required for the current configuration in background … you can query `configurationModelPercentageAvailable` to determine progress … If the download fails, the completion handler is invoked with an `NSError`, and the `configurationModelStatus` goes back to `DownloadRequired`. If the download succeeds, the completion handler is invoked with `nil` NSError."*
- `configurationModelPercentageAvailable`: a float from 0.0 to 1.0.
- The class comment says: *"Best practice is to confirm availability of models and drive download with user awareness and interaction before engaging workflows that need this processor."* This matches the product decision to download only with the user's permission.
- Pixel formats: in Swift, `supportedPixelFormats: [OSType]`. The ObjC name `frameSupportedPixelFormats` is `NS_REFINED_FOR_SWIFT`. **[probe]** It returns only `'RGhA'` (`kCVPixelFormatType_64RGBAHalf`).
- **[probe] Model status on this Mac is already `Ready` (2), with percentage 1.0**, for both 100×100 and 1920×1920 configurations. No download was triggered by this research. Something else had already fetched the model, or the OS ships it. Because of that, the download path could not be watched here; that is left to the later Enhance ticket.

**[probe] 4× run.** A 400×300 input gave a 1600×1200 output in about 0.6 s wall time, using `VTFrameProcessor.startSession(configuration:)`, `VTSuperResolutionScalerParameters(… submissionMode: .random …)` and `process(parameters:completionHandler:)`. Two gotchas came out of this:

- **The Swift overload trap.** `try await proc.process(parameters: p)` compiles, but it resolves to the `AsyncSequence`-returning overload (`VideoToolbox.swiftinterface` line 43). That overload does nothing unless you iterate it, and the output buffer stayed all zeros. Use the completion-handler form, or iterate the sequence.
- **Alpha is lost.** See §2.3.

---

## 2. Getting images in and out without losing alpha

### 2.1 Use files, not stdout

The Rust `output()` in `tauri-plugin-shell` 2.6.0 collects stdout line by line: `CommandEvent::Stdout(line) => { stdout.extend(line); stdout.push(NEWLINE_BYTE); }` ([plugins/shell/src/process/mod.rs](https://github.com/tauri-apps/plugins-workspace/blob/v2/plugins/shell/src/process/mod.rs), `output()` near line 511).

The line reader, `tauri_utils::io::read_line`, splits on `\n` **or** `\r` and keeps the delimiter ([crates/tauri-utils/src/io.rs](https://github.com/tauri-apps/tauri/blob/dev/crates/tauri-utils/src/io.rs)). So every `\n` or `\r` byte in a PNG would get an extra `0x0A` after it. Raw mode (`set_raw_out(true)`) still passes through the same `output()` loop that adds a newline per chunk.

Binary data over stdout through `output()` is therefore **not byte-safe**. `spawn()` with `set_raw_out(true)` and your own reassembly would work, but that is more glue for no gain. This finding is from reading the code; it was not run.

**Contract:** the Rust side writes the current image as an RGBA PNG to a temp file and passes `--in <path> --out <path>`. The helper writes an RGBA PNG and prints **one JSON object on stdout**. Apple frameworks print their own NSLog noise on **stderr** (**[probe]**: `Invalid input width`, `Fail to create effect configuration`), so stderr must not be parsed.

### 2.2 Keep alpha on the Vision path

The masked image is `32BGRA` with transparent black outside the subject. Writing it with `CIContext.writePNGRepresentation(…, format: .RGBA8, colorSpace: sRGB)` keeps alpha **[probe]**. Pass an sRGB colour space explicitly so colours don't shift.

Use `croppedToInstancesExtent: false`. The output then stays the same size as the input, so Placement does not move, and the app's own Trim can tighten it afterwards.

### 2.3 Enhance drops alpha

**[probe]** Results:
- An opaque input gave alpha 1.0 everywhere, as expected.
- The Vision cutout (transparent corners, raw half-float `(0,0,0,0)`) came back with a corner of `(0.0157, 0.0157, 0.0157, 1.0)`, and the written PNG had **0 fully transparent pixels out of 1,920,000**.

The scaler only accepts `'RGhA'` buffers, yet it treats the image as opaque video. The helper therefore has to split and recombine:

1. Upscale the colour channels with Super Resolution, from an un-premultiplied source composited on a neutral colour.
2. Upscale the alpha channel separately. Two options:
   - Run it through the scaler as a grey image, or
   - Use Core Image's Lanczos scale (`CILanczosScaleTransform`).
3. Recombine with `CIBlendWithMask`, or by setting alpha from the upscaled mask.

All of these are built-in Core Image steps, not hand-written pixel loops. Which alpha option looks better on memes is a question for ticket 08 ("Test Apple Vision and Super Resolution on the test set"). Also seen in the probe: the edge pixel of the opaque test, `(0.90, 0.95, 1.00)`, came out as `(0.76, 0.89, 0.72)`, while centre pixels matched exactly. That is an edge artefact worth looking at in the same ticket.

---

## 3. Tauri 2 sidecar setup

From [v2.tauri.app/develop/sidecar](https://v2.tauri.app/develop/sidecar/) and [/reference/config](https://v2.tauri.app/reference/config/):

- Add `"bundle": { "externalBin": ["binaries/sticker-helper"] }`. Paths are relative to `src-tauri`.
- The file on disk must be named `binary-name{-target-triple}{.system-extension}`, for example `src-tauri/binaries/sticker-helper-aarch64-apple-darwin`. Get the triple with `rustc --print host-tuple` (Rust 1.84+). The config reference warns *"don't forget to provide binaries for all targeted platforms"*.
- **Avoiding a Windows/Linux binary:** platform files `tauri.macos.conf.json`, `tauri.windows.conf.json` and `tauri.linux.conf.json` are merged into the main config by JSON Merge Patch (RFC 7396) ([v2.tauri.app/develop/configuration-files](https://v2.tauri.app/develop/configuration-files/)). Put `externalBin` only in `tauri.macos.conf.json`. Arrays are replaced whole, not merged, so keep `externalBin` out of the base file.
- **Running it from Rust:** `app.shell().sidecar("sticker-helper")?.args([...]).output().await?`. The `Output` struct has `status`, `stdout: Vec<u8>` and `stderr: Vec<u8>` (mod.rs line 166). `Shell::sidecar()` is just `Command::new_sidecar(program)`, which resolves the binary next to the current executable ([plugins/shell/src/lib.rs](https://github.com/tauri-apps/plugins-workspace/blob/v2/plugins/shell/src/lib.rs), line 71). It does no capability or scope check. **Capabilities only gate calls from JavaScript.**
- **Running it from JS (not recommended):** this needs `shell:allow-execute` or `shell:allow-spawn`, with `{ "name": "binaries/sticker-helper", "sidecar": true, "args": [...] }` and per-argument validators. Avoid it: calling from Rust keeps the webview from ever being able to run processes.
- **Long-running jobs** (the model download): use `spawn()`. It returns `(Receiver<CommandEvent>, CommandChild)`, and stdout arrives as `CommandEvent::Stdout(line)` events. That fits progress output as JSON Lines.
- **Plugin:** `tauri-plugin-shell` 2.6.0 ([docs.rs](https://docs.rs/tauri-plugin-shell/latest/tauri_plugin_shell/process/struct.Command.html)). License: **Apache-2.0 OR MIT** (`plugins/shell/LICENSE.spdx`: `PackageLicenseDeclared: Apache-2.0`, `PackageLicenseDeclared: MIT`; LICENSE_APACHE-2.0 and LICENSE_MIT files). The plugin page says the shell `open` API is deprecated in favour of the Opener plugin. Sidecar and command support are not deprecated ([v2.tauri.app/plugin/shell](https://v2.tauri.app/plugin/shell/)).
- **Bundling and signing:** `tauri-bundler` copies external binaries into `Contents/MacOS` and adds them to the sign list before the app bundle (*"Sign frameworks and sidecar binaries first, per apple, signing must be done inside out"*, [crates/tauri-bundler/src/bundle/macos/app.rs](https://github.com/tauri-apps/tauri/blob/dev/crates/tauri-bundler/src/bundle/macos/app.rs), lines 98–122). Signing and notarising details belong to ticket 05.

### Building the helper with the Command Line Tools only

**[probe]** `swiftc -O -target arm64-apple-macos14 helper.swift` and `-target x86_64-apple-macos14` both build. `lipo -create` makes a universal binary that runs, and `vtool` shows `minos 14.0, sdk 27.3`.

Code for macOS 26 or 15.4 only must sit behind `@available(macOS 26, *)` functions. A top-level `guard #available` does not satisfy the compiler for later declarations **[probe]**.

For a single-arch target name the file `…-aarch64-apple-darwin` or `…-x86_64-apple-darwin`. For a `universal-apple-darwin` Tauri build, ship the lipo'd binary under that triple. A SwiftPM package (`swift build -c release --triple arm64-apple-macosx14.0`) also works without Xcode; bgbgone and vision-rs both do this.

---

## 4. Runtime feature detection

The helper is the single source of truth. A `caps` command prints, for example:

```json
{"macos":"27.3","subjectLift":true,
 "enhance":{"supported":true,"scaleFactors":[4],"maxInput":1920,"model":"ready","percent":1.0}}
```

- **`subjectLift`**: `#available(macOS 14, *)`. The API has no separate "supported" flag. A run that finds no subject returns an empty `results`; report that as a normal "no subject found" outcome, not a crash.
- **`enhance.supported`**: `#available(macOS 26, *) && VTSuperResolutionScalerConfiguration.isSupported && supportedScaleFactors.contains(4)`.
- **`enhance.model`**: the model status is per configuration (*"models that the system needs for the current configuration"*), so check it on a configuration with representative inputs: `.image`, scale factor 4, and the real input size. On this Mac it was `Ready` at both 100×100 and 1920×1920 **[probe]**. Re-check before each Enhance.
- **Windows and Linux:** no sidecar is bundled. The Rust command returns all features as `false` behind `#[cfg(target_os = "macos")]`, so the UI hides both buttons.
- **Input size:** Enhance is only offered for images under 52px on the longest side, at 4× per step (52 → 208 → 832). That stays far inside the 1920×1920 limit. The helper should still reject anything over 1920 with a clear error.

## 5. Triggering the one-time model download

1. The user agrees, in the UI.
2. Rust calls `spawn()` on `sticker-helper enhance-download`.
3. The helper builds a configuration. If `configurationModelStatus == .downloadRequired`, it calls `downloadConfigurationModel(completionHandler:)`.
4. While the download runs, it prints `{"progress":0.42}` lines every ~250 ms from `configurationModelPercentageAvailable`. On finish it prints `{"done":true}`. On an `NSError` it prints `{"error":"<localizedDescription>","code":N}` and exits non-zero.
5. Per the header, a failed download goes back to `DownloadRequired`, so "retry" is just calling the command again.
6. Rust forwards each line to the webview as a Tauri event.

**Not verified here:**
- The download itself: the model was already present, and the ticket rules out downloading.
- Whether the download needs any entitlement or network permission from an unsandboxed, non-App-Store app.
- How long it takes.

These go to the later Enhance ticket.

## 6. Alternatives compared

| Option | What you write | Unsafe / FFI | Build | Verdict |
|---|---|---|---|---|
| **Swift sidecar** (recommended) | ~100–200 lines of Swift glue around Apple APIs, plus a JSON contract | none | `swiftc` or SwiftPM, CLT only **[probe]** | Least code, crash-isolated, simplest to replace |
| `objc2-vision` 0.3.2 + `objc2-video-toolbox` 0.3.2 (in-process Rust) | The same logic in Rust, plus CVPixelBuffer and Core Image plumbing (`objc2-core-image`, `objc2-core-video`), plus `block2` closures for completion handlers | **every method is `unsafe fn`** ([docs.rs VNInstanceMaskObservation](https://docs.rs/objc2-vision/latest/objc2_vision/struct.VNInstanceMaskObservation.html), [VTSuperResolutionScalerConfiguration](https://docs.rs/objc2-video-toolbox/latest/objc2_video_toolbox/struct.VTSuperResolutionScalerConfiguration.html)) | cargo only | Workable; more and riskier glue. The Swift-refined conveniences are lost (`supportedScaleFactors` comes back as `NSArray<NSNumber>`) |
| `swift-rs` 1.0.9 (Swift in-process) | The same Swift code, plus `@_cdecl` FFI wrappers using `SRString` and `SRData`, plus a `build.rs` `SwiftLinker` | FFI boundary | `swift build` from `build.rs`; its README warns that Tauri's `minimumSystemVersion` must be ≥ 10.15 or `libswiftCore` fails to load ([README](https://github.com/Brendonovich/swift-rs)) | Strictly more glue than a sidecar |
| `apple-vision` 0.18.0 (doom-fish/vision-rs) | Rust calls to `generate_scaled_foreground_mask_in_path` etc., then your own compositing of mask and image | wrapped as safe | Builds a bundled Swift bridge with `swift build` in `build.rs`; docs.rs says it needs *"Xcode with the macOS SDK"* | Subject lifting only (mask, not a cut-out); **no VideoToolbox**; 2 stars, young. Not worth adopting |
| `bgbgone` v1.2.23 (Arthur-Ficial/bgbgone) as the sidecar | Nothing for subject lifting | none | SwiftPM, CLT only (README: *"no Xcode needed"*) | `Package.swift` sets `platforms: [.macOS(.v26)]` (the code itself only needs macOS 14); releases are arm64-only; includes an HTTP server mode and 49 filters; **no Enhance**, so a second helper would still be needed. Useful reference only |

### Existing open-source code that wraps subject lifting

- **bgbgone**: <https://github.com/Arthur-Ficial/bgbgone>. A Swift CLI that does stdin to stdout or file to file. Exit codes: 0 ok, 1 user error, 2 parse error or no subject, 3 Vision unavailable. Supports `--crop` and `--channels alpha`. Uses `VNGenerateForegroundInstanceMaskRequest` plus `generateScaledMaskForImage` (`Sources/Algorithms/ForegroundMask.swift`). Depends on `apple/swift-argument-parser` (Apache-2.0, not checked further). 22 stars, last push 2026-11-07, 2 contributors.
- **apple-vision (vision-rs)**: <https://github.com/doom-fish/vision-rs>. Rust bindings with a bundled Swift bridge. `src/segmentation/mod.rs` exposes `generate_foreground_instance_mask_in_path`, `generate_scaled_foreground_mask_in_path` and `generate_foreground_instance_mask_observation_in_path`, all macOS 14+, returning 8-bit masks as `Vec<u8>`. Last push 2026-12-02.
- No Tauri plugin for Vision subject lifting turned up in a web search.

## 7. Licenses (exact)

| Component | License as recorded | Where it's stated |
|---|---|---|
| `tauri-plugin-shell` 2.6.0 | Apache-2.0 OR MIT | `plugins/shell/LICENSE.spdx` (`PackageLicenseDeclared: Apache-2.0`, `PackageLicenseDeclared: MIT`); `LICENSE_APACHE-2.0`, `LICENSE_MIT` |
| `objc2-vision`, `objc2-video-toolbox` 0.3.2 | Zlib OR Apache-2.0 OR MIT ("trio-licensed … at your option"). The core crates `objc2`, `block2`, `objc2-foundation`, `objc2-encode` are **MIT only** | `madsmtm/objc2` `LICENSE.md`. GitHub's API reports `NOASSERTION` because the setup is mixed. LICENSE.md also notes that the bindings are derived from Apple SDKs and that *"it is unclear whether distributing derived works such as these crates are allowed"* |
| `swift-rs` 1.0.9 | MIT OR Apache-2.0 | `Cargo.toml` `license = "MIT OR Apache-2.0"`; `LICENSE-MIT`, `LICENSE-APACHE`. GitHub's API reports only `Apache-2.0` |
| `apple-vision` 0.18.0 | MIT OR Apache-2.0 | `Cargo.toml`; `LICENSE-MIT`, `LICENSE-APACHE`. GitHub's API reports only `Apache-2.0` |
| `bgbgone` 1.2.23 | MIT, "Copyright (c) 2026 Arthur Ficial" | `LICENSE` |
| Apple Vision, VideoToolbox, Core Image | System frameworks under the macOS license; linked dynamically, nothing redistributed | — |

None of these are copyleft. If the recommended sidecar is built, the only new library is `tauri-plugin-shell` (Apache-2.0 OR MIT); the helper itself links only system frameworks.

## 8. Open points handed on

- The model download path: progress cadence, failure modes, and whether any entitlement is needed (later Enhance ticket).
- Which way of upscaling alpha looks right on memes, and the edge-pixel colour shift seen in the 4× probe (ticket 08).
- Whether to ship arm64-only or universal (ticket 05, together with signing).
