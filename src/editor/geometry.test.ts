import { expect, test } from "bun:test";
import type { PixelRect } from "@/bindings/PixelRect";
import type { Recipe } from "@/bindings/Recipe";
import {
  boxFromScreen, boxToScreen, canTrim, centred, contentRect, cropped, drawnRect, drawnSize, filled, fitted, type ImageInfo,
  lockedSide, overhang, placedAt, shrunkToContent, squareCanvas, trimBox, type Turn, turnedImage, uncropped, untouched,
  toolsKey, trimNote, withCanvasSide, withDraggedEdge, withDrawnSide, withEnhanceSettled, withFrame, withOutput, withRemoveBackground, withScale,
  withTrim, withTypedPosition, timesLarger, sourceRect,
} from "./geometry";

/** 300 × 200 with see-through edges: 20 left, 10 top, 40 right, 30 bottom. */
const image: ImageInfo = { width: 300, height: 200, trimBoxes: [{ x: 20, y: 10, width: 240, height: 160 }] };
const large: ImageInfo = { width: 1080, height: 720, trimBoxes: [{ x: 0, y: 0, width: 1080, height: 720 }] };

const base = untouched(image, { output: "sticker" } as Recipe);
const at = (r: Recipe) => ({ x: r.placement.x, y: r.placement.y });
const TURNS: Turn[] = ["left", "right", "flipHorizontal", "flipVertical"];

test("Manual: 100% on a full Canvas, centred", () => {
  expect(base).toMatchObject({ canvas: { width: 512, height: 512 }, trim: false, crop: null, placement: { scalePercent: 100, x: 106, y: 156 } });
});

test("Fit and Fill stay within 100%, and Fit never hangs off", () => {
  expect(fitted(image, base).placement.scalePercent).toBe(100);
  expect(filled(image, base).placement.scalePercent).toBe(100);
  for (let height = 60; height <= 512; height += 7) {
    const r = { ...base, canvas: { width: 512, height } };
    const fit = fitted(large, r);
    expect(Object.values(overhang(large, fit))).toEqual([0, 0, 0, 0]);
    const fill = drawnSize(large, filled(large, r));
    expect(fill.width >= 512 && fill.height >= height).toBe(true);
  }
});

test("Scale keeps the content's centre and its range", () => {
  const r = withScale(large, untouched(large, base), 50);
  expect([drawnSize(large, r), at(r)]).toEqual([{ width: 540, height: 360 }, { x: -14, y: 76 }]);
  expect(withScale(large, r, 500).placement.scalePercent).toBe(100);
  expect(withScale(large, r, 0).placement.scalePercent).toBeGreaterThan(0);
  expect(drawnSize(large, withDrawnSide(large, r, "height", 333)).height).toBe(333);
});

test("a typed Canvas side keeps the content centred; 511 and back to 512 ends where it began", () => {
  const smaller = withCanvasSide(image, base, "height", 300);
  expect([smaller.canvas, at(smaller)]).toEqual([{ width: 512, height: 300 }, { x: 106, y: 50 }]);
  expect(withCanvasSide(image, withCanvasSide(image, base, "height", 511), "height", 512)).toEqual(base);
  expect(withCanvasSide(image, base, "height", 600)).toEqual(base);
  expect(withCanvasSide(image, base, "height", 0).canvas.height).toBe(1);
  expect(squareCanvas(image, smaller)).toEqual(base);
});

/** How far the content is from where the Center button would put it. */
const offCentre = (r: Recipe) => {
  const [a, c] = [at(r), at(centred(image, r))];
  return { x: a.x - c.x, y: a.y - c.y };
};

test("many small Canvas and Scale steps never drift: centred stays centred, off-centre keeps its offset", () => {
  for (const start of [base, placedAt(base, 13, -8)]) {
    const offset = offCentre(start);
    let r = start;
    for (let height = 511; height >= 412; height--) {
      r = withCanvasSide(image, r, "height", height);
      expect(offCentre(r)).toEqual(offset);
    }
    r = start;
    for (let i = 1; i <= 200; i++) {
      r = withScale(image, r, 100 - i / 10);
      expect(offCentre(r)).toEqual(offset);
    }
    expect(withScale(image, r, 100)).toEqual(start);
    expect(withCanvasSide(image, withCanvasSide(image, start, "width", 511), "width", 512)).toEqual(start);
    expect(withOutput(image, withOutput(image, start, "packIcon"), "sticker")).toEqual(start);
  }
});

test("a typed X or Y leaves at least 1 px of the content on the Canvas", () => {
  const typed = (axis: "x" | "y", v: number) => at(withTypedPosition(image, base, axis === "x" ? "width" : "height", v));
  expect(typed("x", 1e10)).toEqual({ x: 511, y: 156 });
  expect(typed("x", -1e10)).toEqual({ x: -299, y: 156 });
  expect(typed("y", 1e10)).toEqual({ x: 106, y: 511 });
  expect(typed("y", -1e10)).toEqual({ x: 106, y: -199 });
  expect(typed("x", -40.4)).toEqual({ x: -40, y: 156 });
  // The other axis stays, also when a drag has taken the content off the Canvas.
  expect(at(withTypedPosition(image, placedAt(base, 0, 900), "width", 5))).toEqual({ x: 5, y: 900 });
});

test("a dragged Canvas edge leaves the content where it is relative to the opposite edge", () => {
  expect(at(withDraggedEdge(base, "bottom", 400))).toEqual({ x: 106, y: 156 });
  expect(at(withDraggedEdge(base, "top", 400))).toEqual({ x: 106, y: 44 });
  expect(at(withDraggedEdge(base, "left", 400.4))).toEqual({ x: -6, y: 156 });
  expect(withDraggedEdge(base, "right", 9999).canvas.width).toBe(512);
});

test("the locked side is the 512 one; a square keeps the last lock", () => {
  expect(lockedSide({ width: 512, height: 300 }, "height")).toBe("width");
  expect(lockedSide({ width: 300, height: 512 }, "width")).toBe("height");
  expect(lockedSide({ width: 512, height: 512 }, "height")).toBe("height");
});

test("Shrink canvas to image shrinks the side that isn't 512 to what is visible", () => {
  const r = shrunkToContent(image, base, "width")!;
  expect([r.canvas, at(r)]).toEqual([{ width: 512, height: 200 }, { x: 106, y: 0 }]);
  expect(shrunkToContent(image, r, "width")).toBe(null);
  // Hanging off the top: only the visible part counts.
  const cut = shrunkToContent(image, placedAt(base, 0, -50), "width")!;
  expect([cut.canvas.height, cut.placement.y]).toEqual([150, -50]);
  expect(shrunkToContent(image, placedAt(base, 600, 0), "width")).toBe(null);
  expect(shrunkToContent(image, { ...base, output: "packIcon" }, "width")).toBe(null);
  // Upright content on a square: the width has more empty space, whichever side is locked.
  const upright = centred(image, { ...base, orientation: { quarterTurns: 1, mirrored: false } });
  expect(shrunkToContent(image, upright, "width")!.canvas).toEqual({ width: 200, height: 512 });
});

test("overhang is counted clockwise from the top", () => {
  expect(overhang(image, placedAt(base, -7, -3))).toEqual({ top: 3, right: 0, bottom: 0, left: 7 });
  expect(overhang(image, placedAt(base, 220, 320))).toEqual({ top: 0, right: 8, bottom: 8, left: 0 });
});

test("Trim on and off keeps the visible pixels where they are", () => {
  const on = withTrim(image, base, true);
  expect(canTrim(image, base)).toBe(true);
  expect(canTrim(large, base)).toBe(false);
  expect([contentRect(image, on), at(on)]).toEqual([image.trimBoxes[0], { x: 126, y: 166 }]);
  expect(withTrim(image, on, false)).toEqual(base);
});

test("Crop keeps the Scale and the visible pixels, overrides Trim, and Reset crop undoes it exactly", () => {
  for (const scale of [100, 50, 33.3, 71.7]) {
    const r = withScale(image, withTrim(image, base, true), scale);
    const all = drawnRect(image, r);
    const box: PixelRect = { x: all.x + 9, y: all.y + 5, width: all.width - 20, height: all.height - 11 };
    const c = cropped(image, r, box);
    expect(c.placement).toEqual({ scalePercent: r.placement.scalePercent, x: box.x, y: box.y });
    // The box is in whole Canvas pixels, the Crop in whole image pixels: within a pixel of each other.
    const size = drawnSize(image, c);
    expect(Math.abs(size.width - box.width) <= 1 && Math.abs(size.height - box.height) <= 1).toBe(true);
    expect(uncropped(image, c)).toEqual(r);
  }
});

test("an applied Crop is drawn at exactly the box's size and place", () => {
  for (const scale of [1.3, 9.26, 33.3, 51.149, 71.7, 90, 99.9, 100]) {
    for (const source of [image, large]) {
      const r = withScale(source, withTrim(source, untouched(source, base), true), scale);
      const all = drawnRect(source, r);
      // Small, middling and whole sides, against either edge and in between.
      const spans = (from: number, room: number) =>
        [1, 2, 3, 7, Math.ceil(room / 2), room - 1, room]
          .filter((size) => size >= 1 && size <= room)
          .flatMap((size) => [0, 1, Math.floor((room - size) / 2), room - size - 1, room - size]
            .filter((at) => at >= 0 && at <= room - size)
            .map((at) => ({ from: from + at, size })));
      for (const h of spans(all.x, all.width)) {
        for (const v of spans(all.y, all.height)) {
          const box = { x: h.from, y: v.from, width: h.size, height: v.size };
          expect(drawnRect(source, cropped(source, r, box))).toEqual(box);
        }
      }
    }
  }
});

const ZOOMS = [0.37, 0.5, 1, 1.1, 2, 6, 13.3];

test("the crop box goes to the library and back; moving keeps its size, dragging a side keeps the opposite one", () => {
  const content = { x: -37, y: 11, width: 301, height: 199 };
  const box = { x: -20, y: 30, width: 101, height: 57 };
  for (const zoom of ZOOMS) {
    const screen = boxToScreen(box, content, zoom);
    expect(boxFromScreen(screen, content, zoom)).toEqual(box);
    // Travel in screen pixels, halves of a Canvas pixel included.
    for (let i = -40; i <= 40; i++) {
      const by = (i * zoom) / 4;
      const moved = boxFromScreen({ ...screen, x: screen.x + by, y: screen.y + by }, content, zoom);
      expect([moved.width, moved.height]).toEqual([box.width, box.height]);
      const right = boxFromScreen({ ...screen, width: screen.width + by, height: screen.height + by }, content, zoom);
      expect([right.x, right.y]).toEqual([box.x, box.y]);
      const left = boxFromScreen({ x: screen.x + by, y: screen.y + by, width: screen.width - by, height: screen.height - by }, content, zoom);
      expect([left.x + left.width, left.y + left.height]).toEqual([box.x + box.width, box.y + box.height]);
    }
    // One arrow step is one Canvas pixel, with Shift ten.
    expect(boxFromScreen({ ...screen, x: screen.x + zoom }, content, zoom)).toEqual({ ...box, x: box.x + 1 });
    expect(boxFromScreen({ ...screen, y: screen.y - 10 * zoom }, content, zoom)).toEqual({ ...box, y: box.y - 10 });
  }
});

test("a crop box stays inside the content and is at least one pixel", () => {
  const content = { x: 10, y: 20, width: 100, height: 50 };
  for (const zoom of ZOOMS) {
    expect(boxFromScreen({ x: -500, y: -500, width: 5000, height: 5000 }, content, zoom)).toEqual(content);
    expect(boxFromScreen({ x: 5000, y: 5000, width: 0, height: 0 }, content, zoom)).toEqual({ x: 109, y: 69, width: 1, height: 1 });
  }
});

test("four turns, two flips, and left then right all end where they began, Crop included", () => {
  const start = placedAt({ ...withScale(image, base, 33.3), crop: { x: 11, y: 7, width: 101, height: 50 } }, 13, -8);
  const apply = (...turns: Turn[]) => turns.reduce((r, t) => turnedImage(image, r, t), start);
  expect(apply("right", "right", "right", "right")).toEqual(start);
  expect(apply("left", "left", "left", "left")).toEqual(start);
  expect(apply("left", "right")).toEqual(start);
  expect(apply("flipHorizontal", "flipHorizontal")).toEqual(start);
  expect(apply("flipVertical", "flipVertical")).toEqual(start);
  expect(apply("flipHorizontal", "flipVertical")).toEqual(apply("right", "right"));
});

/** Where the image pixel (x, y) ends up on the whole turned image, applying one turn at a time. */
function follow(turns: Turn[], x: number, y: number) {
  let [w, h] = [image.width, image.height];
  for (const t of turns) {
    if (t === "right") [x, y, w, h] = [h - 1 - y, x, h, w];
    else if (t === "left") [x, y, w, h] = [y, w - 1 - x, h, w];
    else if (t === "flipHorizontal") x = w - 1 - x;
    else y = h - 1 - y;
  }
  return { x, y };
}

test("Crop and Trim box follow the same pixels through every pair of turns", () => {
  const box = image.trimBoxes[0];
  for (const a of TURNS) for (const b of TURNS) for (const c of TURNS) {
    const r = [a, b, c].reduce<Recipe>((q, t) => turnedImage(image, q, t), { ...base, crop: box });
    const corners = [follow([a, b, c], box.x, box.y), follow([a, b, c], box.x + box.width - 1, box.y + box.height - 1)];
    const [x, y] = [Math.min(corners[0].x, corners[1].x), Math.min(corners[0].y, corners[1].y)];
    expect([r.crop!.x, r.crop!.y]).toEqual([x, y]);
    // The same rect worked out from the orientation alone.
    expect(trimBox(image, r)).toEqual(r.crop!);
  }
});

test("switching the output keeps the content the same way off the centre", () => {
  const icon = withOutput(image, base, "packIcon");
  expect([icon.canvas, at(icon)]).toEqual([{ width: 100, height: 100 }, { x: -100, y: -50 }]);
  expect(withOutput(image, icon, "sticker")).toEqual(base);
});

/** 300 × 200, enlarged 2× by the suggested factor (240 × 160 without its see-through edges: 4×). */
const enhanced = (r: Recipe): Recipe => withEnhanceSettled(image, r, { ...r, enhance: { on: true, factor: "suggested" } });

test("Enhance makes its pixels the new 100% and Fits; turning it off goes back to the image's own size", () => {
  const on = enhanced(base);
  expect(contentRect(image, on)).toEqual({ x: 0, y: 0, width: 600, height: 400 });
  expect(drawnRect(image, on)).toEqual({ x: 0, y: 85, width: 512, height: 341 });
  // Without the see-through edges the image is smaller, so the suggested factor is a bigger one.
  expect(contentRect(image, enhanced({ ...base, trim: true }))).toEqual({ x: 80, y: 40, width: 960, height: 640 });
  expect(withEnhanceSettled(image, on, { ...on, enhance: { ...on.enhance, on: false } }).placement).toEqual(base.placement);
});

test("Enhance: the same factor keeps the Placement, a Crop with another one Fits, and a large image turns it off", () => {
  const on = enhanced(base);
  const off = withScale(image, on, 50);
  expect(withEnhanceSettled(image, on, off)).toBe(off);
  const small = withEnhanceSettled(image, on, cropped(image, on, { x: 100, y: 100, width: 200, height: 200 }));
  expect(small.enhance.on).toBe(true);
  expect(drawnRect(image, small)).toEqual({ x: 0, y: 0, width: 512, height: 512 });
  const icon = withEnhanceSettled(image, on, withOutput(image, on, "packIcon"));
  expect(icon.enhance.on).toBe(false);
  expect(drawnRect(image, icon)).toEqual({ x: 0, y: 16, width: 100, height: 67 });
});

test("a Crop of an enhanced image shows the same pixels in the same place", () => {
  const on: Recipe = { ...enhanced(base), enhance: { on: true, factor: "x2" } };
  const box = { x: 101, y: 151, width: 211, height: 133 };
  const crop = cropped(image, on, box);
  const k = on.placement.scalePercent / 100;
  const drawn = drawnRect(image, crop);
  // Within the two enhanced pixels a source pixel makes.
  for (const side of ["x", "y", "width", "height"] as const) expect(Math.abs(drawn[side] - box[side])).toBeLessThanOrEqual(2);
  const left = (r: Recipe) => r.placement.x - contentRect(image, r).x * k;
  expect(Math.abs(left(crop) - left(on))).toBeLessThanOrEqual(0.5);
  expect(at(uncropped(image, crop))).toEqual(at(on));
});

test("what Remove background leaves is the content's size with Trim on, and the pixels that stay don't move", () => {
  const cut = { x: 30, y: 20, width: 100, height: 80 };
  const trimmed = withTrim(large, untouched(large, base), true);
  const wanted = { ...trimmed, removeBackground: { keepText: true, edge: 0 } };
  const known: ImageInfo = { ...large, cuts: new Map([[toolsKey(large, wanted), cut]]) };
  const on = withRemoveBackground(known, trimmed, wanted.removeBackground);
  expect(contentRect(known, on)).toEqual(cut);
  expect(at(on)).toEqual({ x: trimmed.placement.x + 30, y: trimmed.placement.y + 20 });
  expect(at(withRemoveBackground(known, on, null))).toEqual(at(trimmed));
  expect(contentRect(known, { ...on, trim: false })).toEqual({ x: 0, y: 0, width: 1080, height: 720 });
  expect(canTrim(known, on)).toBe(true);
});

test("Fit takes the larger Scale where rounding to whole pixels keeps the other side on the Canvas", () => {
  // Suggested Stickers with Enhance: 2× of 400 × 133 on 512 × 170, 4× of 250 × 5 on 512 × 10.
  for (const [width, height, scalePercent, canvas] of [[400, 133, 64, 170], [250, 5, 51.2, 10]]) {
    const source: ImageInfo = { width, height, trimBoxes: [{ x: 0, y: 0, width, height }] };
    const suggested: Recipe = {
      ...base, trim: true, enhance: { on: true, factor: "suggested" }, canvas: { width: 512, height: canvas },
      placement: { scalePercent, x: 0, y: 0 },
    };
    const off = withEnhanceSettled(source, suggested, { ...suggested, enhance: { on: false, factor: "suggested" } });
    const on = withEnhanceSettled(source, off, { ...off, enhance: { on: true, factor: "suggested" } });
    expect(drawnSize(source, on)).toEqual({ width: 512, height: canvas });
    expect(Object.values(overhang(source, on))).toEqual([0, 0, 0, 0]);
  }
});

/** Two frames with their subjects in different places, as the tools left them. */
function cutFrames(trim: boolean) {
  const whole = { x: 0, y: 0, width: 1080, height: 720 };
  const start: Recipe = { ...withScale(large, { ...untouched(large, base), trim }, 33.3), removeBackground: { keepText: true, edge: 0 } };
  const twice: ImageInfo = { ...large, trimBoxes: [whole, whole] };
  const known: ImageInfo = {
    ...twice,
    cuts: new Map([
      [toolsKey(twice, start), { x: 100, y: 50, width: 301, height: 200 }],
      [toolsKey(twice, { ...start, frame: 1 }), { x: 17, y: 205, width: 500, height: 333 }],
    ]),
  };
  return { known, start };
}

test("another frame with Remove background on keeps the visible pixels still, and coming back ends where it began", () => {
  const { known, start } = cutFrames(true);
  const k = start.placement.scalePercent / 100;
  /** Where the Source Image's own corner lies on the Canvas. */
  const corner = (r: Recipe) => [r.placement.x - contentRect(known, r).x * k, r.placement.y - contentRect(known, r).y * k];
  let r = start;
  for (let i = 0; i < 9; i++) {
    r = withFrame(known, r, i % 2 ? 0 : 1);
    corner(r).forEach((v, axis) => expect(Math.abs(v - corner(start)[axis])).toBeLessThanOrEqual(1));
  }
  expect(withFrame(known, r, 0)).toEqual(start);
});

test("another frame without Remove background keeps the Placement", () => {
  const { known, start } = cutFrames(true);
  const plain = { ...start, removeBackground: null };
  expect(withFrame(known, plain, 1)).toEqual({ ...plain, frame: 1 });
});

test("with Remove background on, Trim is off only when the result is known to fill the image", () => {
  const whole = { x: 0, y: 0, width: 1080, height: 720 };
  const on: Recipe = { ...untouched(large, base), trim: true, removeBackground: { keepText: true, edge: 0 } };
  const left = (cut: PixelRect): ImageInfo => ({ ...large, cuts: new Map([[toolsKey(large, on), cut]]) });
  // Not run yet.
  expect([canTrim(large, on), trimNote(large, on)]).toEqual([true, ""]);
  expect([canTrim(left({ ...whole, width: 900 }), on), trimNote(left(whole), on)]).toEqual([true, "Nothing to trim"]);
  expect(canTrim(left(whole), { ...on, trim: false })).toBe(false);
  // The source has see-through edges of its own.
  const edged: ImageInfo = { ...image, cuts: new Map([[toolsKey(image, on), image.trimBoxes[0]]]) };
  expect(canTrim(edged, on)).toBe(true);
});

test("the note beside Trim says why it can't be used, and nothing when it can", () => {
  expect(trimNote(image, base)).toBe("");
  expect(trimNote(large, base)).toBe("Nothing to trim");
  expect(trimNote(image, { ...base, crop: { x: 0, y: 0, width: 9, height: 9 } })).toBe("Off while cropped");
});

test("cut-outs of one image share a grid: whatever is switched in whatever order, nothing moves and no side is a pixel off", () => {
  // As cartoon.jfif with and without its text (TKT-41), and awkward ones.
  const cutsOf: [PixelRect, PixelRect][] = [
    [{ x: 9, y: 0, width: 1071, height: 1071 }, { x: 90, y: 487, width: 990, height: 584 }],
    [{ x: 1, y: 3, width: 1079, height: 1068 }, { x: 333, y: 1, width: 747, height: 1070 }],
  ];
  const source: ImageInfo = { ...image, width: 1080, height: 1071, trimBoxes: [{ x: 0, y: 0, width: 1080, height: 1071 }] };
  const start = { ...untouched(source, base), trim: true };
  const [text, bare] = [true, false].map((keepText) => ({ keepText, edge: 0 }));
  for (const [withText, without] of cutsOf) {
    const cuts = new Map([
      [toolsKey(source, { ...start, removeBackground: text }), withText],
      [toolsKey(source, { ...start, removeBackground: bare }), without],
    ]);
    const cut: ImageInfo = { ...source, cuts };
    for (let scale = 1; scale <= 100; scale += 0.37) {
      const off = withScale(cut, start, scale);
      const whole = drawnRect(cut, off);
      const on = (r: Recipe, tool: typeof text | null) => withRemoveBackground(cut, r, tool);
      expect(on(on(off, text), bare)).toEqual(on(off, bare));
      expect(on(on(off, bare), text)).toEqual(on(off, text));
      expect(on(on(on(off, text), bare), null)).toEqual(off);
      for (const tool of [text, bare]) {
        const drawn = drawnRect(cut, on(off, tool));
        // Both reach the image's right and bottom sides.
        if (drawn.width > 1) expect(drawn.x + drawn.width).toBe(whole.x + whole.width);
        if (drawn.height > 1) expect(drawn.y + drawn.height).toBe(whole.y + whole.height);
      }
    }
  }
});

test("a cut-out's drawn size is the one Rust renders", () => {
  // The same numbers as in `a_cut_out_is_resized_from_edge_to_edge_on_the_grid_of_its_image` in src-tauri/src/pipeline.rs.
  const source: ImageInfo = { ...image, width: 40, height: 30, trimBoxes: [{ x: 0, y: 0, width: 40, height: 30 }] };
  const r: Recipe = { ...untouched(source, base), trim: true, removeBackground: { keepText: false, edge: 0 } };
  const cut: ImageInfo = { ...source, cuts: new Map([[toolsKey(source, r), { x: 5, y: 7, width: 21, height: 13 }]]) };
  for (const [scale, width, height] of [[50, 10, 6], [47.4, 10, 6], [30, 6, 4], [90, 18, 12], [3, 1, 1]]) {
    expect(drawnSize(cut, withScale(cut, r, scale))).toEqual({ width, height });
  }
});

test("turns and flips keep a cut-out's size, and Reset crop puts everything back even when the tools were switched while cropped", () => {
  const source: ImageInfo = { ...image, width: 1080, height: 1071, trimBoxes: [{ x: 0, y: 0, width: 1080, height: 1071 }] };
  const small: ImageInfo = { ...source, width: 120, height: 90, trimBoxes: [{ x: 0, y: 0, width: 120, height: 90 }] };
  const bare = { keepText: false, edge: 0 };
  const turns: Turn[] = ["flipHorizontal", "flipVertical", "left", "right"];
  for (const [from, subject, enhance] of [
    [source, { x: 90, y: 487, width: 990, height: 584 }, false],
    [source, { x: 333, y: 1, width: 700, height: 1069 }, false],
    [small, { x: 7, y: 11, width: 95, height: 63 }, true],
  ] as const) {
    const cuts = new Map<string, PixelRect>();
    const cut: ImageInfo = { ...from, cuts };
    const start: Recipe = { ...untouched(from, base), trim: true, enhance: { on: enhance, factor: "x4" } };
    const times = timesLarger(cut, start);
    // What the tool leaves of the image, however it is turned.
    for (const quarterTurns of [0, 1, 2, 3]) {
      for (const mirrored of [false, true]) {
        const r = { ...start, orientation: { quarterTurns, mirrored }, removeBackground: bare };
        const { x, y, width, height } = trimBox({ ...from, trimBoxes: [subject] }, r);
        cuts.set(toolsKey(cut, r), { x: x * times, y: y * times, width: width * times, height: height * times });
      }
    }
    for (let scale = 7; scale <= 100; scale += 1.37) {
      const off = withScale(cut, start, scale);
      const on = withRemoveBackground(cut, off, bare);
      const size = drawnSize(cut, on);
      for (const turn of turns) {
        const { width, height } = drawnSize(cut, turnedImage(cut, on, turn));
        expect(turn === "left" || turn === "right" ? { width: height, height: width } : { width, height }).toEqual(size);
      }
      for (const r of [on, turnedImage(cut, on, "right"), turnedImage(cut, on, "flipHorizontal")]) {
        const all = drawnRect(cut, r);
        const c = cropped(cut, r, { x: all.x + 1, y: all.y + 2, width: all.width - 3, height: all.height - 2 });
        expect(uncropped(cut, c)).toEqual(r);
        expect(uncropped(cut, withRemoveBackground(cut, c, null))).toEqual(withRemoveBackground(cut, r, null));
      }
    }
  }
});

test("a Crop of an enhanced image stays inside it when one side is only pulled in a little", () => {
  for (const [side, factor] of [[40, "x16"], [60, "x8"], [128, "x4"], [250, "x4"], [250, "x2"]] as const) {
    const small: ImageInfo = { ...image, width: side, height: side, trimBoxes: [{ x: 0, y: 0, width: side, height: side }] };
    const r = fitted(small, { ...untouched(small, base), trim: true, enhance: { on: true, factor } });
    const all = drawnRect(small, r);
    for (let by = 0; by <= 12; by++) {
      for (const box of [{ ...all, width: all.width - by }, { ...all, height: all.height - by }, { ...all, x: all.x + by, width: all.width - by }]) {
        const { crop } = cropped(small, r, box);
        if (!crop) throw new Error("no Crop");
        expect(Math.min(crop.x, crop.y)).toBeGreaterThanOrEqual(0);
        expect(Math.min(crop.width, crop.height)).toBeGreaterThanOrEqual(1);
        expect(Math.max(crop.x + crop.width, crop.y + crop.height)).toBeLessThanOrEqual(side);
      }
    }
  }
});

test("a second Crop never brings back what the first one removed", () => {
  for (const [side, factor] of [[1000, null], [40, "x16"], [128, "x4"], [250, "x2"]] as const) {
    const source: ImageInfo = { ...image, width: side, height: side, trimBoxes: [{ x: 0, y: 0, width: side, height: side }] };
    const start: Recipe = { ...untouched(source, base), trim: true, enhance: { on: factor !== null, factor: factor ?? "suggested" } };
    for (const scale of [31, 47.4, 77.7, 94, 100]) {
      const r = withScale(source, start, scale);
      const all = drawnRect(source, r);
      const once = cropped(source, r, { ...all, width: Math.round(all.width / 2), height: Math.round(all.height / 3) });
      const kept = drawnRect(source, once);
      for (let by = 1; by < Math.min(40, kept.width, kept.height); by++) {
        const twice = cropped(source, once, { x: kept.x + by, y: kept.y + by, width: kept.width - by, height: kept.height - by });
        const [first, second] = [sourceRect(source, once), sourceRect(source, twice)];
        expect(second.x).toBeGreaterThanOrEqual(first.x);
        expect(second.y).toBeGreaterThanOrEqual(first.y);
        expect(second.x + second.width).toBeLessThanOrEqual(first.x + first.width);
        expect(second.y + second.height).toBeLessThanOrEqual(first.y + first.height);
      }
    }
  }
});
