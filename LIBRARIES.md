# Libraries

Every third-party library, model and platform framework the app uses, with its license. Update this file the moment a library is chosen, changed or removed.

**Why this exists**: GPL and AGPL libraries are allowed, but they force the whole app onto the same license. The **Permissive replacement** column lists what would need replacing to move the app back to MIT.

**Current repo license**: MIT (see `LICENSE`). It switches to GPL-3.0 if any library below is GPL, or to AGPL-3.0 if any is AGPL. The **Copyleft?** column shows which ones trigger that.

| Library / model | Version | License | Copyleft? | Used for | Where in the code | Permissive replacement |
|---|---|---|---|---|---|---|
| image (`image`) + zune-jpeg (`zune-jpeg`) | 0.25.10 / 0.5.17 | MIT OR Apache-2.0 (zune-jpeg also Zlib) | No | Decoding all import formats, EXIF orientation, turning and flipping, placing the content on the Canvas, the PNG files handed to the helper and read back; zune-jpeg directly for CMYK output on the embedded-profile path (image-webp stays inside `image` for WebP decoding) | `src-tauri/src/import.rs`, `pipeline.rs` (`orient`, `compose`), `tools.rs` | n/a (already permissive) |
| tiff (`tiff`, the copy `image` already uses) | 0.11.3 | MIT | No | CMYK TIFF: raw ink values for the embedded-profile path, and reading a TIFF's ICC profile (`image` drops it when the picture is small) | `src-tauri/src/import.rs` | n/a (already permissive) |
| moxcms (`moxcms`) | 0.9.3 | BSD-3-Clause OR Apache-2.0 | No | ICC / CMYK / Display P3 / Adobe RGB to sRGB | `src-tauri/src/import.rs` | n/a (already permissive) |
| fast_image_resize (`fast_image_resize`) | 6.2.0 | MIT OR Apache-2.0 | No | The only resizer (Lanczos3, alpha-aware): preview bitmaps and export use the same output | `src-tauri/src/pipeline.rs` (`resize_to_scale`) | n/a (already permissive) |
| libwebp-sys (`libwebp-sys`, bundles libwebp 1.6.0) | 0.14.5 | MIT; libwebp BSD-3-Clause | No | WebP encode at method 4: lossless first, then lossy step-down | `src-tauri/src/encode.rs` | n/a (already permissive) |
| oxipng (`oxipng`, pulls `libdeflater`) | 10.2.1 | MIT (libdeflater Apache-2.0) | No | Lossless PNG encode and shrink, straight from the pixels (no quantiser) | `src-tauri/src/encode.rs` | n/a (already permissive) |
| same-file (`same-file`) | 1.0.6 | Unlicense OR MIT | No | Telling whether a save would land on the Source Image, whatever the path's spelling or links | `src-tauri/src/save.rs` | n/a (already permissive) |
| tempfile (`tempfile`) | 3.27.0 | MIT OR Apache-2.0 | No | Replacing a file on Save: written beside it, then renamed over it, so a failed write leaves the old file; the temporary folder for the helper's files; temporary folders in tests | `src-tauri/src/save.rs`, `tools.rs`, `settings.rs` (tests) | n/a (already permissive) |
| clipboard-rs (`clipboard-rs`) | 0.3.6 | MIT | No | Cmd+V: copied Finder files and image data, called directly from two Tauri commands | `src-tauri/src/clipboard.rs` | n/a (already permissive) |
| Tauri store plugin (`tauri-plugin-store`, Rust side only) | 2.5.1 | MIT OR Apache-2.0 | No | Settings kept between launches: Scroll zoom mode, Snap distance, last save folder | `src-tauri/src/settings.rs` | n/a (already permissive) |
| objc2-app-kit (`objc2-app-kit`) + block2 (`block2`), the copies Tauri already uses | 0.3.2 / 0.6.2 | Zlib OR Apache-2.0 OR MIT / MIT | No | macOS only: NSEvent local monitor reading each scroll's phase, to tell a wheel mouse from a trackpad | `src-tauri/src/scroll.rs` | n/a (already permissive) |
| imageproc (`imageproc`) | 0.27.0 | MIT | No | Edge: erode and blur the alpha channel after Remove background | `src-tauri/src/pipeline.rs` (`soften_edge`) | n/a (already permissive) |
| Tauri shell plugin (`tauri-plugin-shell`) | 2.6.0 | Apache-2.0 OR MIT | No | Finding the macOS Swift helper sidecar (which `std::process` then runs, so that it can be stopped) and running its model download | `src-tauri/src/tools.rs` | n/a (already permissive) |
| Tauri opener plugin (`tauri-plugin-opener`, its Rust function only) | 2.7.3 | Apache-2.0 OR MIT | No | 'Show in Finder' after a save: shows the file selected in the system's file manager | `src-tauri/src/lib.rs` (`show_saved_file`) | n/a (already permissive) |
| ts-rs (`ts-rs`) | 12.0.1 | MIT | No | Generating the TypeScript types from the Rust ones: the Recipe, what import and paste return, the menu, scroll and settings events, the saved settings, what Save sends and returns, which Mac tools work and what a run of them came to | `src-tauri/src/recipe.rs`, `lib.rs`, `clipboard.rs`, `menu.rs`, `scroll.rs`, `settings.rs`, `encode.rs`, `save.rs`, `tools.rs` → `src/bindings/` (`bun run bindings`) | n/a (already permissive) |
| Konva (`konva`) | 10.14.0 | MIT | No | Canvas editor: rendering, dragging, clipping, edge handles | `src/editor/CanvasView.tsx`, `Artwork.tsx`, `Draggable.tsx` | n/a (already permissive) |
| react-image-crop (`react-image-crop`) | 11.1.2 | ISC | No | The Crop tool's box (free, no dependencies): thirds lines, eight handles, arrow keys (its dimming mask is hidden; we dim outside the box ourselves) | `src/editor/CropTool.tsx`, its look in `src/index.css` | n/a (already permissive) |
| React (`react`, `react-dom`) | 19.3.1 | MIT | No | UI framework for the webview | `src/` | n/a (already permissive) |
| react-konva (`react-konva`) | 19.3.2 | MIT | No | React bindings for Konva | same as Konva | n/a (already permissive) |
| Tauri dialog plugin (`@tauri-apps/plugin-dialog` + `tauri-plugin-dialog`) | 2.9.0 (2.x) | MIT OR Apache-2.0 | No | Open… file dialog, save-folder picker, "Discard changes?" and "Replace the file?" prompts | `src/editor/import.ts`, `save.ts`, `SaveDialog.tsx`, `src-tauri/src/lib.rs` (plugin init) | n/a (already permissive) |
| zundo (`zundo`) | 2.3.0 | MIT | No | Undo/redo history for the Recipe (100-step `limit`; `pause()`/`resume()` merges arrow-nudge bursts) | `src/editor/store.ts` | n/a (already permissive) |
| Zustand (`zustand`) | 5.1.0 | MIT | No | Editor state store that zundo wraps | `src/editor/store.ts`, `Shell.tsx` (`useStore` for the history) | n/a (already permissive) |
| Tauri (`tauri`, `tauri-build`, `@tauri-apps/api`, `@tauri-apps/cli`) | 2.13.1 / 2.8.1 / 2.13.0 / 2.13.1 | Apache-2.0 OR MIT | No | Desktop app shell, IPC (commands, binary `ipc::Response`) | `src-tauri/`, `src/` | n/a (already permissive) |
| serde (`serde`, `serde_json`) | 1.0.230 / 1.0.157 | MIT OR Apache-2.0 | No | (De)serialisation across IPC (the Recipe, the menu, scroll and settings events, what Save sends and returns), of the saved settings, and reading the helper's answers | `src-tauri/src/recipe.rs`, `lib.rs`, `clipboard.rs`, `menu.rs`, `scroll.rs`, `settings.rs`, `encode.rs`, `save.rs`, `tools.rs` | n/a (already permissive) |
| shadcn/ui (`shadcn`, components copied into `src/components/ui/`) | 4.24.1 | MIT | No | UI components (style `base-nova`) and their Tailwind theme | `src/components/ui/`, `src/index.css` | n/a (already permissive) |
| Base UI (`@base-ui/react`) | 1.10.0 | MIT | No | Headless primitives under the shadcn/ui components, and the Save dialog's cards | `src/components/ui/`, `src/editor/SaveDialog.tsx` | n/a (already permissive) |
| Tailwind CSS (`tailwindcss`, `@tailwindcss/vite`) + tw-animate-css (`tw-animate-css`) | 4.3.5 / 1.5.0 | MIT | No | Styling | `src/index.css`, every component | n/a (already permissive) |
| class-variance-authority (`class-variance-authority`) + cn (`cn`) | 0.7.1 / 0.5.2 | Apache-2.0 / MIT | No | Component variants and class merging (shadcn/ui helpers) | `src/components/ui/`, `src/lib/utils.ts` | n/a (already permissive) |
| Lucide icons (`lucide-react`) | 1.94.0 | ISC | No | Toolbar and inspector icons, the spinners (the Save dialog's and the wait spinners of TKT-59), the checkbox's tick | `src/editor/Shell.tsx`, `Inspector.tsx`, `icons.ts`, `SaveDialog.tsx`, `src/editor/Spinner.tsx`, `src/components/ui/dialog.tsx`, `src/components/ui/checkbox.tsx` | n/a (already permissive) |
| Geist font (`@fontsource-variable/geist`) | 5.3.1 | OFL-1.1 | No (the OFL covers the font files only, not the app) | UI font | `src/index.css` | n/a |
| @napi-rs/canvas (`@napi-rs/canvas`) | 1.2.1 | MIT | No | Tests only (not shipped): lets Konva draw without a browser, to compare the preview with Rust's output | `src/editor/artwork.test.ts` | n/a |
| Vite (`vite`, `@vitejs/plugin-react`) + TypeScript (`typescript`) | 8.4.5 / 6.3.1 / 6.0.3 | MIT / MIT / Apache-2.0 | No | Build tooling only (not shipped) | `vite.config.ts`, `tsconfig.json` | n/a |
| GitHub Actions: `tauri-apps/tauri-action`, `actions/checkout`, `oven-sh/setup-bun`, `dtolnay/rust-toolchain` | v1 / v7 / v2 / stable | MIT | No | Building the releases on GitHub only (not shipped) | `.github/workflows/release.yml` | n/a |

## Platform frameworks

These ship with the operating system and aren't bundled, so they don't affect the repo license.

| Framework | OS | Used for |
|---|---|---|
| Vision (subject lifting, text recognition) | macOS 14+ | Background removal, and keeping caption text |
| VideoToolbox (Super Resolution) | macOS 26+ | Enhance |
| Core Image | macOS 14+ | The helper's pixel work: Lanczos scaling, masks, transparency, reading and writing its PNGs |
