# Libraries

Every third-party library, model and platform framework the app uses, with its license. Update this file the moment a library is chosen, changed or removed.

**Why this exists**: GPL and AGPL libraries are allowed, but they force the whole app onto the same license. The **Permissive replacement** column lists what would need replacing to move the app back to MIT.

**Current repo license**: MIT (see `LICENSE`). It switches to GPL-3.0 if any library below is GPL, or to AGPL-3.0 if any is AGPL. The **Copyleft?** column shows which ones trigger that.

| Library / model | Version | License | Copyleft? | Used for | Where in the code | Permissive replacement |
|---|---|---|---|---|---|---|
| Konva (`konva`) | 10.14.0 | MIT | No | Canvas editor: rendering, dragging, clipping, edge handles, preview export | not built yet | n/a (already permissive) |
| React (`react`, `react-dom`) | 19.3.1 | MIT | No | UI framework for the webview | not built yet | n/a (already permissive) |
| react-konva (`react-konva`) | 19.3.2 | MIT | No | React bindings for Konva | not built yet | n/a (already permissive) |
| Tauri dialog plugin (`@tauri-apps/plugin-dialog` + `tauri-plugin-dialog`) | 2.9.0 (2.x) | MIT OR Apache-2.0 | No | Open… file dialog, save-folder picker, "Discard changes?" prompt | not built yet | n/a (already permissive) |
| zundo (`zundo`) | 2.3.0 | MIT | No | Undo/redo history for the editor state (100-step `limit`; debounced `handleSet` merges arrow nudges) | not built yet | n/a (already permissive) |
| Zustand (`zustand`) | 5.1.0 | MIT | No | Editor state store that zundo wraps | not built yet | n/a (already permissive) |

## Platform frameworks

These ship with the operating system and aren't bundled, so they don't affect the repo license.

| Framework | OS | Used for |
|---|---|---|
| Vision (subject lifting) | macOS 14+ | Background removal |
| VideoToolbox (Super Resolution) | macOS 26+ | Enhance |
