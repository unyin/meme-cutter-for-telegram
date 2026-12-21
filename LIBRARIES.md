# Libraries

Every third-party library, model and platform framework the app uses, with its license. Update this file the moment a library is chosen, changed or removed.

**Why this exists**: GPL and AGPL libraries are allowed, but they force the whole app onto the same license. The **Permissive replacement** column lists what would need replacing to move the app back to MIT.

**Current repo license**: MIT (see `LICENSE`). It switches to GPL-3.0 if any library below is GPL, or to AGPL-3.0 if any is AGPL. The **Copyleft?** column shows which ones trigger that.

| Library / model | Version | License | Copyleft? | Used for | Where in the code | Permissive replacement |
|---|---|---|---|---|---|---|
| image (`image`) + zune-jpeg (`zune-jpeg`) | 0.25.10 / 0.5.17 | MIT OR Apache-2.0 (zune-jpeg also Zlib) | No | Decoding all import formats, EXIF orientation; zune-jpeg directly for CMYK output on the embedded-profile path (image-webp stays inside `image` for WebP decoding) | not built yet | n/a (already permissive) |
| moxcms (`moxcms`) | 0.9.3 | BSD-3-Clause OR Apache-2.0 | No | ICC / CMYK / Display P3 / Adobe RGB to sRGB | not built yet | n/a (already permissive) |
| fast_image_resize (`fast_image_resize`) | 6.2.0 | MIT OR Apache-2.0 | No | The only resizer (Lanczos3, alpha-aware): preview bitmaps and export use the same output | not built yet | n/a (already permissive) |
| libwebp-sys (`libwebp-sys`, bundles libwebp 1.6.0) | 0.14.5 | MIT; libwebp BSD-3-Clause | No | WebP encode at method 4: lossless first, then lossy step-down | not built yet | n/a (already permissive) |
| png (`png`) + oxipng (`oxipng`, pulls `libdeflater`) | 0.18.1 / 10.2.1 | MIT OR Apache-2.0 / MIT (libdeflater Apache-2.0) | No | Lossless PNG encode and shrink (no quantiser) | not built yet | n/a (already permissive) |
| clipboard-rs (`clipboard-rs`) | 0.3.6 | MIT | No | Cmd+V: copied Finder files and image data, called directly from two Tauri commands | not built yet | n/a (already permissive) |
| Tauri store plugin (`@tauri-apps/plugin-store` + `tauri-plugin-store`) | 2.5.1 | MIT OR Apache-2.0 | No | Settings kept between launches: last save folder, Scroll zoom mode, Snap distance | not built yet | n/a (already permissive) |
| objc2-app-kit (`objc2-app-kit`) | 0.3.2 | Zlib OR Apache-2.0 OR MIT | No | macOS only: NSEvent local monitor reading each scroll's phase, to tell a wheel mouse from a trackpad | not built yet | n/a (already permissive) |
| imageproc (`imageproc`) | 0.27.0 | MIT | No | Edge slider: erode and blur the alpha channel after Remove background | not built yet | n/a (already permissive) |
| Tauri shell plugin (`tauri-plugin-shell`) | 2.x | Apache-2.0 OR MIT | No | Calling the macOS Swift helper sidecar | not built yet | n/a (already permissive) |
| ts-rs (`ts-rs`) | 12.0.1 | MIT | No | Generating the TypeScript Recipe type from the Rust struct | not built yet | n/a (already permissive) |
| Konva (`konva`) | 10.14.0 | MIT | No | Canvas editor: rendering, dragging, clipping, edge handles, preview export | not built yet | n/a (already permissive) |
| React (`react`, `react-dom`) | 19.3.1 | MIT | No | UI framework for the webview | not built yet | n/a (already permissive) |
| react-konva (`react-konva`) | 19.3.2 | MIT | No | React bindings for Konva | not built yet | n/a (already permissive) |
| Tauri dialog plugin (`@tauri-apps/plugin-dialog` + `tauri-plugin-dialog`) | 2.9.0 (2.x) | MIT OR Apache-2.0 | No | Open… file dialog, save-folder picker, "Discard changes?" prompt | not built yet | n/a (already permissive) |
| zundo (`zundo`) | 2.3.0 | MIT | No | Undo/redo history for the Recipe (100-step `limit`; `pause()`/`resume()` merges arrow-nudge bursts) | not built yet | n/a (already permissive) |
| Zustand (`zustand`) | 5.1.0 | MIT | No | Editor state store that zundo wraps | not built yet | n/a (already permissive) |

## Platform frameworks

These ship with the operating system and aren't bundled, so they don't affect the repo license.

| Framework | OS | Used for |
|---|---|---|
| Vision (subject lifting) | macOS 14+ | Background removal |
| VideoToolbox (Super Resolution) | macOS 26+ | Enhance |
