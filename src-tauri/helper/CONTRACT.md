# The helper contract

Remove background and Enhance are done by a small command line program, the **helper**, which ships next to the app as a Tauri sidecar called `sticker-helper`. macOS has one: [macos/sticker-helper.swift](macos/sticker-helper.swift), compiled by `src-tauri/build.rs`. Windows and Linux have none, so the app shows both tools disabled there. This page is what a helper for another OS has to do.

## Rules for every command

- One command per run: `sticker-helper <command> [options]`.
- Images go in and out as PNG files, 8-bit RGBA, sRGB, transparency not premultiplied. The app makes the paths and deletes the files. Never write image data to stdout.
- The answer is **one JSON object on one line of stdout**. Only `enhance-download` writes several.
- Stderr is ignored, so log there.
- A failure is `{"error":"<text for the user>","code":<number>}` and a non-zero exit code.
- The app may kill a command at work, when another image is opened. So a command is one process, with no children that keep stdout open, and writes nothing that has to be cleaned up but its `--out` file.
- Unknown fields are ignored, so a helper may add its own.

## `caps`

What this computer can do. Run once at startup, so it must be quick and must not download anything.

```json
{"macos":"27.3","subjectLift":true,"enhance":{"supported":true,"scaleFactors":[4],"maxInput":1920,"model":"ready","percent":1}}
```

| Field | Meaning |
|---|---|
| `macos` | OS version. Used to say "Needs macOS 26 or later". |
| `subjectLift` | Remove background works. |
| `enhance.supported` | Enhance works, perhaps after a download. The other `enhance` fields may be left out when it is `false`. |
| `enhance.scaleFactors` | What one pass can enlarge by. |
| `enhance.maxInput` | Longest side one pass takes, in px. |
| `enhance.model` | `ready`, `downloading` or `downloadRequired`. |
| `enhance.percent` | How much of the model is there, 0 to 1. |

## `remove-background --in <png> --out <png> [--keep-text]`

Makes everything but the subjects transparent. The size and the colours of what stays don't change, and transparency already in the image stays. With `--keep-text`, each line of text also stays, as a box with its own background.

- Done: `{"subjects":1,"textLines":3}`
- Vision misses some subjects at first, so the macOS helper asks it a second time with a black margin around the picture, and then for overlapping parts of it. A subject found in two parts counts twice in `subjects`; the app only checks whether it is 0.
- No subject found: `{"subjects":0}`, exit code 0, and no file is written. This is a normal answer, not a failure.

## `enhance --in <png> --out <png> --factor 2|4|8|16`

Enlarges to exactly `factor` times the width and height. Transparency is enlarged too, with no dark rim along its edge.

- Done: `{"width":1024,"height":768}`
- It must take a longest side of up to 511 px for 2 and 4, and of up to 256 px for 8 and 16. Anything it can't take is a failure, never a smaller result.
- A blank result is a failure as well. Apple's scaler gives one without an error for some shapes, so the macOS helper checks for it.

## `enhance-download`

Fetches whatever `enhance` needs. It runs beside the app's other work and writes a line about every 250 ms:

```json
{"progress":0.42}
{"done":true}
```

When nothing is missing it answers `{"done":true}` at once. After a failure, running it again tries again.

## Adding one for another OS

1. Build it as `src-tauri/binaries/sticker-helper-<target triple>` (`.exe` on Windows), for example from `build.rs`, as macOS does.
2. List it as `externalBin` in `tauri.windows.conf.json` or `tauri.linux.conf.json`. Keep it out of `tauri.conf.json`: the other systems would then fail to build without it.
3. In `src-tauri/src/tools.rs`, let `Tools::here` ask the helper on that OS too, and word its reasons for that OS.
