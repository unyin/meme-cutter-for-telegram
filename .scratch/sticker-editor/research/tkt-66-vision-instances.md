# Vision per-subject masks (TKT-66)

Research for TKT-66 (epic MAP-3), for the V2 subject picker (TKT-67). Researched 2026-12-30.

**Sources:**
- Apple's developer documentation, read through its JSON data endpoints (`developer.apple.com/tutorials/data/documentation/vision/….json`), because the HTML pages render with JavaScript.
- The SDK headers and Swift interface in the Command Line Tools, SDK 27.3: `Vision.framework/Headers/VNObservation.h`, `VNGenerateForegroundInstanceMaskRequest.h` and `Vision.swiftmodule/arm64e-apple-macos.swiftinterface`.
- The transcript of WWDC23 session 10176, "Lift subjects from images in your app" (Apple).
- The repo: `src-tauri/helper/macos/sticker-helper.swift`, `src-tauri/helper/CONTRACT.md`, and spec sections 6.7, 13.2 and 14.

Facts settled by running code on this Mac are marked **[probe]**. That means macOS 27.3, Apple silicon, Swift 6.4 from the Command Line Tools. The probe files are throwaway and live outside the repo, in `/private/tmp/claude-501/s/202823141610/scratchpad/tkt66/`:
- `probe.swift` reads the instance data and checks stability.
- `compose.swift` builds pictures with several subjects from cut-outs of the test memes.
- `iter.swift` checks the macOS 27 tap-to-segment request.

---

## Short answer

1. **Yes, the helper can get one mask per subject, on macOS 14 and later.** It needs no OS bump and no new framework. The helper already calls `VNGenerateForegroundInstanceMaskRequest` and asks for `allInstances` at once. Asking for `IndexSet(integer: n)` gives subject *n* alone. The helper's parts pass (TKT-58) already does exactly this.
2. **Vision gives no per-subject bounds, point or confidence.** It gives:
   - a label map (`instanceMask`, one byte per pixel, 0 = background, subjects numbered 1…n),
   - the label set (`allInstances`),
   - one `confidence` for the whole observation.

   The helper has to work out bounds, a point inside and the area itself from the label map or from each subject's full-size mask. That is cheap.
3. **Labels must not be stored in the Recipe.**
   - Apple says *"the ordering of these IDs is not guaranteed"*.
   - On this Mac, the same bytes gave the same labels every time.
   - But a 4 px crop, a mirror image or the black margin renumbered the subjects. Mirroring also merged two of them into one.
   - Everything before Remove background in the pipeline (Orientation, Crop, Enhance, the frame) changes those bytes.

   So store **a point inside the chosen subject**, plus its bounds as a fallback. Find the subject again by the label under that point, or else by the most overlap with the bounds.
4. **The retries fit if the helper numbers the subjects itself.**
   - The margin retry only shifts coordinates.
   - The parts pass yields separate observations, each with its own labels 1…n. The same subject also turns up in several parts. So the helper must merge overlapping part masks into one subject and give its own order, for example by reading order.
5. **Keep text stays separate.** Text-line boxes are not subjects. They are added after the chosen subjects are joined, so a line over a subject that was left out still comes back as a box.
6. **A possible later route** is `GenerateIterativeSegmentationRequest`. It is new in macOS 27, Swift API only, and needs a model download. It isolates an object from a tap, a box or a scribble. That covers what instance masks can't do: subjects that touch and get merged, and subjects Vision misses.

---

## 1. The APIs

### 1.1 Classic API: `VNGenerateForegroundInstanceMaskRequest` (macOS 14+)

- Availability: macOS 14.0, iOS 17.0 (header `API_AVAILABLE(macos(14.0), ios(17.0), tvos(17.0))`; doc JSON `vngenerateforegroundinstancemaskrequest.json`, "introducedAt 14.0"). Results: `NSArray<VNInstanceMaskObservation*>`. Only `Revision1` exists in SDK 27.3.
- `VNInstanceMaskObservation` (`VNObservation.h` lines 748–791):
  - `instanceMask`: *"The resulting mask represents all instances in a mask image where 0 represents the background and all other values represent the indices of the instances identified. Note that a pixel can only correspond to one instance and not multiple instances."*
  - `allInstances`: *"The IndexSet that encompases all instances except the background"*.
  - `generateMaskForInstances:error:`: *"The low res mask from the selected instances in the resolution of the performed analysis which is not upscaled to the image resolution. … An empty set selects all instances but the background … kCVPixelFormatType_OneComponent32Float"*.
  - `generateScaledMaskForImageForInstances:fromRequestHandler:error:`: *"High res mask with the selected instances preserved while everything else is removed to transparent black."* The helper already uses this one.
  - `generateMaskedImageOfInstances:fromRequestHandler:croppedToInstancesExtent:error:`.
- `confidence` is inherited from `VNObservation`. It is **one number for the whole observation**. No property gives a confidence, bounds or a centre per instance.

### 1.2 Swift API: `GenerateForegroundInstanceMaskRequest` (macOS 15+)

- Availability: `@available(macOS 15.0, iOS 18.0, …)` (swiftinterface line 1976; doc JSON `instancemaskobservation.json`: macOS 15.0+). Its result is `InstanceMaskObservation?`, which has:
  - `allInstances`
  - `allInstancesMask: PixelBufferObservation`, the same label map
  - `confidence: Float`, again one for the whole observation
  - `generateMask(for:)`, `generateScaledMask(for:scaledToImageFrom:)`, `generateMaskedImage(for:imageFrom:croppedToInstancesExtent:)`
  - `instanceAtPoint(_ point: NormalizedPoint) -> IndexSet`: *"Returns an instance at the point you specify."*
- It also has `regionOfInterest: NormalizedRect`.
- The only per-instance addition is `instanceAtPoint`. Reading `instanceMask` at a pixel does the same job on macOS 14 (see §2). The helper is built for macOS 14 (spec 14.1), so the classic API is enough.

### 1.3 Apple's own words on labels (WWDC23 10176)

> "This instance mask maps pixels in the source image to their instance index. The zero index is reserved for the background, and then each foreground instance is labeled sequentially, starting at 1."

> "Beyond being contiguously labeled, **the ordering of these IDs is not guaranteed.**"

> "If you're designing an interactive app, this instance mask is also useful for hit testing."

The session also shows a tap picking one instance: read the label under the tap, and fall back to all instances on 0. The session doesn't state a maximum number of instances.

### 1.4 New in macOS 27: `GenerateIterativeSegmentationRequest`

- Declaration: `@available(macOS 27.0, iOS 27.0, …) final public class GenerateIterativeSegmentationRequest : ImageProcessingRequest, DownloadableAssetsRequest` (swiftinterface lines 1700–1702).
- Apple article: "Isolating an object from a tap, box, or scribble" (`documentation/vision/segmenting-objects-with-iterative-refinement`).
- It is made from `init(seedPoint:)`, `init(seedBox:)` or `init(seedScribbleBuffer:)`. It takes up to 13 include and exclude points (11 with a box). It has `qualityLevel` `.fast`, `.balanced` or `.accurate`.
- It returns one `PixelBufferObservation` mask.
- *"the request uses a machine-learning model that Vision downloads on demand to the device"*. You check `assetStatus` and call `downloadAssets()`. This is the same pattern as Enhance's Super Resolution model.
- **[probe]** `assetStatus` on this Mac is `notReady`. I didn't download the model, so its masks are untested.
- It isn't needed for the V2 picker as asked. It would be the way to:
  - keep one of two subjects that Vision merges,
  - pick a subject that instance masks miss,
  - pick a subject by dragging a box.

  That fits a V3 idea, or a "Restore brush"-type tool.

---

## 2. What the probe found **[probe]**

### 2.1 The label map

- `instanceMask` is pixel format `'L008'` (`kCVPixelFormatType_OneComponent8`, one byte per pixel). It was **512 × 512 for every input**, whatever its size or shape: 512², 1024×1280, 1080×1071 and 2030×700.
- So the analysis resolution is fixed and stretched to a square. A subject in a long thin picture covers few label pixels. For exact bounds, use each subject's full-size mask (`generateScaledMaskForImage(forInstances: [n], from:)`).
- `generateMask(forInstances: [n])` came back at 512×512. The scaled mask came back at the image's size.

### 2.2 The point origin

**`instanceAtPoint` and `pixel(at:)` count y from the top.** This contradicts Apple's general rule.
- Apple's iterative-segmentation article says Vision's normalised coordinates have *"the origin … at the lower-left corner"*.
- But on `manga-cart.png` (empty top fifth), `instanceAtPoint((0.3, 0.15))` returned `[0]` and `(0.3, 0.85)` returned `[1]`.
- Both match row 0 of `instanceMask` being the top of the picture.
- The `instanceAtPoint` doc page says nothing about the origin.

So if the helper ever uses the macOS 15 API, test its coordinates; don't trust the documented convention. Reading `instanceMask` rows directly avoids the question: row 0 is the top.

### 2.3 What Vision finds in pictures with several subjects

I made the test pictures by cutting subjects out of the test memes and laying them side by side on a pale background. A = manga girl, B = cartoon face, C = dark figure, D = the busy-background meme's subject.

| Picture | Subjects found, with bounds (x, from the left) |
|---|---|
| A B C | 2: label 1 = A (x 0.04–0.27), label 2 = B (x 0.31–0.81). **C was not found.** |
| C A B | 2: label 1 = A, label 2 = B. C missed again. |
| B C A | 2: **label 1 = A (right side)**, label 2 = B (left) |
| A B C overlapping by 40 px | **1** instance covering A and part of B |
| A A A | label 1 = the **middle** copy, 2 = left, 3 = right |
| A A B | 1 = left A, 2 = middle A, 3 = B |
| A A B mirrored | 1 = the A now in the middle, **2 = B**, 3 = right A |
| B A D | 1 = A (middle), 2 = D (right), 3 = B (left) |
| A A A A | 4 instances, left to right |
| A A A A mirrored | **3** instances: the right two copies merged into one |

The labels are not in left-to-right order, not by size, and not by position. Vision can also merge subjects that touch, or that merely stand close together, into one instance.

### 2.4 Stability

| Change | Result |
|---|---|
| Same image, 3 runs in one process | Identical: same labels, bit-identical `instanceMask` (SHA-256), same confidence. Every test image. |
| Same image, 3 separate processes | Identical (A B C: `d057c0c5…` each time) |
| Crop 4 px off each side | Same labels here, but a different mask and confidence (0.9448 → 0.9492) |
| Enlarge 2× | Same labels, different mask bytes |
| Mirror | Labels reassigned (A A B), or the count changed (A A A A: 4 → 3) |
| Black margin of a tenth (the helper's retry) | Same labels here, but a different mask and confidence |

Timing: about 0.07 s for the first request in a process, then about 0.01 s.

So labels come out the same when Vision gets the same bytes, on this Mac and this OS, but Apple doesn't promise it. Also, the bytes the helper receives are not fixed for a Recipe. Per spec 13.2 the pipeline is: Orientation → Crop/Trim → Enhance → Remove background. A turn, a crop, an Enhance factor, another frame of an animation, or an OS update with a new model can all renumber, merge or split subjects.

---

## 3. What this means for the picker

### 3.1 What the Recipe stores

Store, for each kept subject:
- **a point inside it**, normalised to the image that Remove background receives;
- **its bounds** in the same space.

Don't store a Vision label. To find the subject again:
1. Take the subject under the point.
2. If the point lands on background or on a merged instance, take the subject whose mask covers most of the stored bounds.
3. If nothing overlaps, report the subject as missing. The app then decides what to do, for example keep all subjects and show a note.

Points are also what Apple's own pattern uses (§1.3). They survive renumbering, because the subject is still under the point.

Open for the grilling ticket (TKT-67):
- Should the point be stored in the coordinates of the Source Image, so that it survives a later Crop? That needs the transform through Orientation, Crop and Enhance.
- What happens in an animation when the subject moves between frames?

### 3.2 Per-subject data the helper can report

For each subject, the helper would compute:
- **bounds** from its full-size mask (or the 512² label map, for speed);
- **a point inside**: the label pixel nearest the centroid. The centroid itself can fall outside a ring- or C-shaped subject.
- **area share**, useful for sorting or for hiding tiny bits.

The only confidence is the observation's. Spec 6.7 already found it useless as a filter ("Vision's confidence can be as low for real small photos as for such shapes"), and the probe saw values from 0.19 to 0.98.

### 3.3 How it combines with the retries (spec 6.7, `sticker-helper.swift`)

- **Whole picture, no margin.** The labels are per observation. Per-subject masks come from `generateScaledMaskForImage(forInstances: [n], from: vision)`, which the `lift` closure can already return.
- **Black margin.** The framed image is larger, so points and bounds must be shifted by `margin` and scaled to the framed size, both before the lookup and after. The masks are already shifted back with `transformed(by: -margin)`.
  - The "whole picture taken for one subject" check (`share > 0.98`) still applies to the union.
  - One extra case: a single subject that covers the whole frame.
- **Parts (TKT-58).**
  - Every part is a separate `lift`, so label 1 in one part has nothing to do with label 1 in the next.
  - Because parts overlap by half, one subject can turn up whole in two parts. CONTRACT.md already notes it "counts twice".
  - For a picker, the helper must **merge part subjects whose full-size masks mostly overlap**, for example by an overlap ratio. Then it lists the merged subjects in whole-picture coordinates.
  - The cut-at-the-border rule (`isCut`) stays as it is.
- **The order shown to the user** should be the helper's own, for example reading order of the bounds' top-left corner. Nothing should rely on Vision's numbering.
- Which stage found a subject (whole, margin, parts) is a detail inside the helper. The contract only needs the subject list.

### 3.4 Keep text

- The text-line boxes (`VNRecognizeTextRequest`, accurate) are added on top of the subject mask after the subjects are joined (`removeBackground`). They have nothing to do with instances.
- With a picker, the simplest rule is that Keep text keeps **all** lines, whichever subjects are kept.
- Side effect: a caption printed over a subject the user dropped still comes back as its box. The grilling should decide whether that is wanted, or whether lines should be kept only where they don't overlap a dropped subject.

### 3.5 Limits the picker inherits

- Merged subjects can't be split, because Vision gives them one label (§2.3). Two figures standing close together may be offered as one.
- Missed subjects can't be picked (C in §2.3). The margin and parts retries only run when the whole picture gives **no** subject. A picture where Vision finds one of two subjects never gets the retries.
- Both limits are what §1.4 (macOS 27, model download) or a manual brush would address.

---

## 4. Contract sketch (not decided; for TKT-67)

- `remove-background … --list`: writes no image and answers
  `{"subjects":[{"bounds":[x,y,w,h],"point":[x,y],"share":0.12}, …]}`
  with coordinates normalised to `--in`, top-left origin, in the helper's own order.
- `remove-background --in --out [--keep-text] [--keep x,y,w,h;…]`: keeps only the subjects matched by those points and bounds. It answers which ones it couldn't find, for example `"missing":[1]`.
- No `--keep`: as now, every subject is kept.

---

## 5. Sources

- Header `Vision.framework/Headers/VNGenerateForegroundInstanceMaskRequest.h` (SDK 27.3)
- Header `Vision.framework/Headers/VNObservation.h`, lines 748–791 (`VNInstanceMaskObservation`)
- `Vision.swiftmodule/arm64e-apple-macos.swiftinterface`:
  - lines 1976–2001: `GenerateForegroundInstanceMaskRequest`
  - lines 2326–2356: `InstanceMaskObservation`
  - lines 1700–1735: `GenerateIterativeSegmentationRequest`
  - lines 249–276: `CoordinateOrigin` and `NormalizedPoint` helpers
- https://developer.apple.com/documentation/vision/vngenerateforegroundinstancemaskrequest (macOS 14.0)
- https://developer.apple.com/documentation/vision/vninstancemaskobservation (macOS 14.0)
- https://developer.apple.com/documentation/vision/instancemaskobservation (macOS 15.0)
- https://developer.apple.com/documentation/vision/instancemaskobservation/instanceatpoint(_:)
- https://developer.apple.com/documentation/vision/normalizedpoint
- https://developer.apple.com/documentation/vision/segmenting-objects-with-iterative-refinement ("Isolating an object from a tap, box, or scribble")
- https://developer.apple.com/videos/play/wwdc2023/10176/ ("Lift subjects from images in your app": transcript)
- Repo files: `src-tauri/helper/macos/sticker-helper.swift` (`lift`, `subjects`, `smallSubjects`, `removeBackground`), `src-tauri/helper/CONTRACT.md`, and `.scratch/sticker-editor/spec.md` §6.7, §13.2 and §14

## Not checked

- Intel Macs, and macOS 14, 15 and 26. Labels might come out differently there for the same bytes; Apple doesn't promise anything either way.
- `GenerateIterativeSegmentationRequest` masks: the model isn't on this Mac, and I didn't download it.
- VisionKit's subject API (`ImageAnalysisInteraction`). Per WWDC23 it runs out of process, is limited in image size and is tied to a view, so it doesn't suit a command-line helper.
