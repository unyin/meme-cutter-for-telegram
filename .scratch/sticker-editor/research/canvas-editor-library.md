# Canvas editor library: research findings

Ticket: [02 Canvas editor library](../issues/02-canvas-editor-library.md). Researched 2026-12-19. Vocabulary is from `GLOSSARY.md`. Every version, date and download count was read from the npm registry (`npm view`, `api.npmjs.org`) or the GitHub API on that day. Bundle sizes are bundlephobia's minified + gzipped figures (`https://bundlephobia.com/api/size?package=<name>@<version>`).

## Recommendation

**Konva** (MIT) drawn through **react-konva** (MIT). React is the natural pairing.

- Konva does the most of the six requirements natively: clipping, turning off image smoothing per layer, region export at an exact pixel size, drag with a position-override hook, and a resize Transformer with a bounding-box hook. It is the most-downloaded and among the most actively released options, and it has the smallest full bundle of the three main candidates.
- Snapping with guide lines isn't built into **any** of the canvas libraries. With Konva it's one `dragmove` handler. Konva's own docs ship a demo of exactly this pattern, but the demo has no license (see below), so it can be used as a reference only. This is the main piece of bespoke glue, and the spec must name it.
- React over Svelte: react-konva is the more mature binding (6.4k stars, last release 2026-10-15, 0 open issues). svelte-konva works with Svelte 5 but is smaller (130 stars, last release 2025-10-16, 8 open issues). Solid has no maintained binding. The final choice of UI framework belongs to ticket 11.

## Candidates at a glance

| | Konva | Fabric.js | interact.js (lighter option) |
|---|---|---|---|
| npm package / version | `konva` 10.14.0 | `fabric` 7.4.0 (`beta` tag 7.5.0-beta.2) | `interactjs` 1.10.29 |
| License (exact) | MIT. The LICENSE file reads "MIT License … Original work Copyright (C) 2011 - 2013 by Eric Rowell (KineticJS) / Modified work Copyright (C) 2014 - present by Anton Lavrenov (Konva)". GitHub shows `NOASSERTION` because of the two-line header, but the text is MIT. [LICENSE](https://github.com/konvajs/konva/blob/master/LICENSE) | MIT. "Copyright (c) 2008-2015 Printio (Juriy Zaytsev, Maxim Chernyak) / Copyright (c) 2016-present Andrea Bogazzi, Shachar Nen and Fabric.js contributors" [LICENSE](https://github.com/fabricjs/fabric.js/blob/master/LICENSE) | MIT (npm `license` field and GitHub `license.spdx_id`) [repo](https://github.com/taye/interact.js) |
| Last release | 10.14.0, 2026-12-09 (GitHub release) | 7.4.0 on npm; repo pushed 2026-12-18 | 1.10.29, 2026-11-22. Previous releases: 2026-08-01, then 2024-03-28 |
| Activity | 15.4k stars, 10 open issues. The CHANGELOG has six releases from 2026-10-14 to 2026-12-09 ([CHANGELOG](https://github.com/konvajs/konva/blob/master/CHANGELOG.md)) | 31.6k stars, 276 open issues | 13.0k stars. Releases are irregular |
| npm downloads, week of 2026-12-11 | 3,823,481 | 1,561,196 | 1,163,712 |
| Bundle (min+gzip) | 57.1 KB for the full build. `konva/lib/Core` plus the shapes you import is smaller ([README "Minimal bundle"](https://github.com/konvajs/konva#3-minimal-bundle)). react-konva adds 44.6 KB, mostly `react-reconciler` | 91.9 KB | 29.1 KB, but it draws nothing. Rendering, clipping and export all have to be built in the DOM or Canvas 2D |
| Framework bindings | `react-konva` 19.3.2 (MIT, peer `react ^19.3.0`), `vue-konva` 4.0.1 (MIT), `svelte-konva` 1.0.1 (MIT, peer `svelte ^5.0.0`, `konva 8 - 10`). Only `solid-konva` 0.1.6, last published 2022-07-24 and by a third party, exists for Solid | None official. The docs menu has no framework integration page ([docs](https://fabricjs.com/docs/)). It's used imperatively through a ref | None. It's vanilla and attaches to DOM elements |

## Requirement by requirement

Key: **Native** = a documented option does it. **Glue** = a small handler written by us using documented hooks. **Bespoke** = we write the feature ourselves.

### 1. Whole-pixel drag, plus 1px arrow-key nudges

- **Konva: glue.** `dragBoundFunc` "must return the absolute position to use", so it can return rounded coordinates. Convert to Canvas pixels first if the preview is zoomed. ([Konva.Node API](https://konvajs.org/api/Konva.Node.html)) Konva has no keyboard API, so arrow keys need a `keydown` handler that adds 1 to `x()` or `y()`.
- **Fabric: glue.** Round `left`/`top` in an `object:moving` handler. The event exists: the aligning-guidelines extension listens to it ([source](https://github.com/fabricjs/fabric.js/blob/master/packages/aligning-guidelines/src/index.ts)). Arrow keys are the same `keydown` glue.
- **interact.js: native for drag, glue for keys.** `interact.snappers.grid()` "create[s] a target that snaps to a grid" ([snapping docs](https://interactjs.io/docs/snapping/)), so a 1px grid gives whole-pixel moves. Arrow keys are the same glue.
- All three need the arrow-key handler. No candidate has keyboard nudging.

### 2. Shift (edges), Alt (centrelines) and Shift+Alt (edge midpoints) snapping, 8px magnetism, guide lines

- **Konva: glue.** Konva has no snapping API. The docs page *Objects Snapping* is "a demo written in user code". It uses `dragmove` to snap and `dragend` to clear. It collects Stage edges and centre as candidates, uses `GUIDELINE_OFFSET = 5` as the threshold, and draws each guide as a dashed `Konva.Line` ([demo](https://konvajs.org/docs/sandbox/Objects_Snapping.html)). That is exactly our feature: read `evt.shiftKey`/`evt.altKey` to choose the edge or centre candidates, and set the threshold to 8. **License caveat:** the docs repo `konvajs/site` has no license (GitHub API `license: null`). Treat the demo as a reference and write our own version. Don't copy it.
- **Fabric: partly native, not a fit as shipped.** `AligningGuidelines` from `fabric/extensions` draws guide lines and snaps. Its `margin` is "At what distance from the shape does alignment begin?" (default 4) ([README](https://github.com/fabricjs/fabric.js/blob/master/packages/aligning-guidelines/src/README.MD)). But it aligns to **other objects'** corners and centres (`getCoords()` plus `getCenterPoint()`), and it is always on ([source](https://github.com/fabricjs/fabric.js/blob/master/packages/aligning-guidelines/src/index.ts)). To snap to the Canvas we'd add an invisible Canvas-sized object and return it from `getObjectsByTarget`. For modifier gating we'd override `getCaCheMapValue` per key state, or dispose and recreate the extension. That is about as much glue as the Konva handler, and it bends someone else's design.
- **interact.js: snapping native, guide lines bespoke.** The `snap` modifier snaps to "the closest target of this array which is within range". `range` is the pointer distance, and `relativePoints` and `offset` shift which point snaps. Snapped coordinates are reported in `event.modifiers` ([snapping docs](https://interactjs.io/docs/snapping/)). The docs never mention drawing guide lines, so we'd draw those ourselves. Snapping element edges rather than the pointer needs `relativePoints` per edge.
- **Also considered: Moveable** (`moveable` 0.53.0, MIT, "Copyright (c) 2019 Daybrush", [LICENSE](https://github.com/daybrush/moveable/blob/master/LICENSE)). It has the best native match. `snappable`, `snapThreshold`, `snapDirections` including `center` "(left + right) / 2" and `middle` "(top + bottom) / 2", `verticalGuidelines`/`horizontalGuidelines`, and guide-line rendering are all documented ([Snappable docs](https://daybrush.com/moveable/release/latest/doc/Moveable.Snappable.html)). It was **rejected on maintenance and size**. Its last npm release was 2023-12-03, the last push to the repo was 2024-06-03, it has 454 open issues, and it is 78.1 KB gzipped, more than Konva. It is also DOM-based, so export would still need separate code.
- **Also considered: Leafer UI** (`leafer-ui` 2.3.5, MIT, active, 70.9 KB gzipped). Snapping only comes from community plugins, `leafer-x-easy-snap` 1.11.0 (MIT) or `leafer-x-snap` 1.0.7 (MIT, last published 2024-12-18), on top of `@leafer-in/editor` ([editor docs](https://www.leaferjs.com/ui/en/plugin/in/editor/)). It has 21,834 weekly downloads, and its README is Chinese-first. That makes it a riskier base than Konva for no real gain.

### 3. Content larger than the Canvas, clipped at the Canvas border

- **Konva: native.** "set the `clip` property of a group or a layer", for example `clip: {x, y, width, height}` ([Clipping Regions](https://konvajs.org/docs/clipping/Clipping_Regions.html)). Put the image in a Group clipped to the Canvas rectangle.
- **Fabric: native.** `clipPath` is "a fabricObject that … define[s] a clipping area" on the canvas ([StaticCanvas API](https://fabricjs.com/api/classes/staticcanvas/)). Fabric also has a `cropping-controls` extension ([extensions index](https://github.com/fabricjs/fabric.js/blob/master/extensions/index.ts)).
- **interact.js: n/a, done in CSS.** A wrapper `div` with `overflow: hidden` does it. It's trivial, but it's DOM rendering, not canvas.

### 4. Live Canvas resize by dragging its edges, content fixed relative to the opposite edge

- **Konva: native handles plus glue.** Attach a `Transformer` to a Rect that represents the Canvas. Use `enabledAnchors` for the four edge-centre handles, `rotateEnabled(false)`, `keepRatio` false ("Should we keep ratio when we are moving edges?"), and `boundBoxFunc` ("operates in absolute coordinates") to round to whole pixels and clamp at 512 ([Transformer API](https://konvajs.org/api/Konva.Transformer.html)). The content's own position is applied by us on each `transform` event, for example "left edge moved by dx, so content x −= dx in Canvas coordinates". That rule belongs to our app, and no library knows it.
- **Fabric: native handles plus the same glue.** Fabric has resize controls on objects ([Configuring controls](https://fabricjs.com/docs/configuring-controls/)), and the same content-position rule is ours to write.
- **interact.js: native handles plus the same glue.** `resizable` with `edges`. `event.rect` and `event.deltaRect` give the new size and the change per event ([resizable docs](https://interactjs.io/docs/resizable/)). The docs mention no integer rounding, so that's ours too.
- None of them does "content fixed relative to the opposite edge" natively. It's a few lines in every option.

### 5. Scale 10% to 1000%, exact values, no smoothing blur at the preview's 1:1 zoom

- Exact Scale is state we keep. Every library accepts a float `scaleX`/`scaleY`. Drawn size is rounded to whole pixels by us, as ticket 01 requires.
- **Konva: native.** `layer.imageSmoothingEnabled(false)` ([Layer API](https://konvajs.org/api/Konva.Layer.html)). Export and `cache()` also accept `imageSmoothingEnabled` ([Node API](https://konvajs.org/api/Konva.Node.html)).
- **Fabric: native.** It has canvas-wide `imageSmoothingEnabled` and per-image `imageSmoothing`, which "also influence[s] if the cacheCanvas for this image uses imageSmoothing" ([StaticCanvas](https://fabricjs.com/api/classes/staticcanvas/), [FabricImage](https://fabricjs.com/api/classes/fabricimage/)). Fabric caches objects by default, which is one more thing to check when chasing blur.
- **interact.js: n/a.** Use CSS `image-rendering: pixelated` on the `<img>` or canvas.

### 6. Export the Canvas at its exact output pixel size

- **Konva: native.** `toCanvas`/`toDataURL`/`toImage` take `x, y, width, height` to "export only a section", plus `pixelRatio` (default 1) and `imageSmoothingEnabled` ([Node API](https://konvajs.org/api/Konva.Node.html)). Exporting the Canvas rectangle at `pixelRatio: 1` gives exactly W×H pixels. Konva 10.6.0 fixed `toCanvas()`/`toDataURL()` "cropping the last pixel row and column of content at a fractional position", so keep positions whole ([CHANGELOG](https://github.com/konvajs/konva/blob/master/CHANGELOG.md)).
- **Fabric: native.** `toDataURL` with `left, top, width, height, multiplier`: "when multiplier is used, cropping is scaled appropriately" ([StaticCanvas](https://fabricjs.com/api/classes/staticcanvas/)). Watch `enableRetinaScaling`, which "scale[s] by devicePixelRatio".
- **interact.js: bespoke.** We'd redraw into an offscreen canvas ourselves.
- **Caveat for ticket 11:** a browser-canvas export resamples with the WebView's own `drawImage`, not Lanczos. If ticket 03 puts high-quality resizing in Rust, the editor should send the Placement numbers (Canvas W×H, Scale, x, y) to the Rust pipeline and keep the Konva export only for preview and thumbnails. Then preview and export match by construction, because they use the same numbers.

## Summary: what each option does natively

| Requirement | Konva | Fabric.js | interact.js |
|---|---|---|---|
| 1. Whole-pixel drag | Glue (`dragBoundFunc`) | Glue (`object:moving`) | Native (1px grid snapper) |
| 1. Arrow keys | Glue | Glue | Glue |
| 2. Modifier snapping + guide lines | Glue (one `dragmove` handler, modelled on the official demo) | Partly native (`AligningGuidelines`), needs overriding | Snapping native, guide lines bespoke |
| 3. Clip at the Canvas border | Native (`clip`) | Native (`clipPath`) | CSS |
| 4. Edge-drag resize | Native handles (`Transformer`) + glue | Native controls + glue | Native (`resizable`) + glue |
| 5. No smoothing at 1:1 | Native | Native | CSS |
| 6. Exact-size export | Native | Native | Bespoke |
| License | MIT | MIT | MIT |
| Size (min+gzip) | 57.1 KB (+44.6 KB react-konva) | 91.9 KB | 29.1 KB |

## Bespoke pieces the spec must name (if Konva is chosen)

1. **Snap handler**: Shift, Alt or both pick the candidate lines, with 8px magnetism, drawing and clearing `Konva.Line` guides. Justification: no maintained canvas library offers modifier-gated snapping to a frame. Moveable is the closest, and it has been unmaintained since 2023.
2. **Pixel rounding** in `dragBoundFunc` and `boundBoxFunc`. A few lines.
3. **Arrow-key nudge**: a `keydown` handler.
4. **Opposite-edge anchoring** during Canvas resize. This is a domain rule, so no library could provide it.

## For `LIBRARIES.md` (whoever records the decision)

- `konva`: MIT, permissive. Canvas editor rendering, drag, clip, Transformer, preview export.
- `react-konva`: MIT, permissive, if React is chosen in ticket 11. Alternatives: `svelte-konva` (MIT) or `vue-konva` (MIT).
- No copyleft is introduced by this choice.

## Open questions

- UI framework: ticket 11 decides. This research only says React has the strongest Konva binding.
- Whether preview resampling (WebView `drawImage`) and export resampling (Rust, per ticket 03) look different enough at non-integer Scales to matter. That's for ticket 11 or the prototype in ticket 09.
- Konva's Objects Snapping demo has no license, so it can't be vendored. This needs confirming if anyone wants to copy it verbatim.
