// The editor's geometry (spec 6.1–6.8): functions from one Recipe to the next, which change nothing and touch no
// pixels. Sizes come from the open image, its trim boxes and what the tools have left of it so far (`cuts`, filled
// by the store), so no function waits for a render. Until a tool has run, its result counts as the whole image,
// and the store asks again afterwards.
//
// A change of the content's size or the Canvas's keeps the content as far off its centred place as it was
// (`keepCentre`), so doing something and undoing it by hand (turning left then right, 511 then 512) ends
// exactly where it started, and many small steps never drift.
import type { CanvasSize } from "@/bindings/CanvasSize";
import type { OpenedImage } from "@/bindings/OpenedImage";
import type { Orientation } from "@/bindings/Orientation";
import type { Output } from "@/bindings/Output";
import type { PixelRect } from "@/bindings/PixelRect";
import type { Placement } from "@/bindings/Placement";
import type { Recipe } from "@/bindings/Recipe";
import type { RemoveBackground } from "@/bindings/RemoveBackground";
import { enhanceTimes, TARGET, validEnhance } from "./enhance";

/** What the geometry needs to know about the open image. */
export type ImageInfo = Pick<OpenedImage, "width" | "height" | "trimBoxes"> & {
  /** What Trim keeps after the tools have run, in pixels of their result, by `toolsKey`. The store fills it. */
  cuts?: ReadonlyMap<string, PixelRect>;
};
export type Side = "width" | "height";
export type Edge = "top" | "right" | "bottom" | "left";
type Size = { width: number; height: number };

export const STICKER_SIDE = TARGET.sticker;
const CANVAS_FOR: Record<Output, CanvasSize> = {
  sticker: { width: STICKER_SIDE, height: STICKER_SIDE },
  packIcon: { width: TARGET.packIcon, height: TARGET.packIcon },
};

/** Scale range in percent (spec 6.2). */
export const MIN_SCALE = 1;
export const MAX_SCALE = 100;

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const otherSide = (side: Side): Side => (side === "width" ? "height" : "width");
/** The Canvas side that dragging this edge changes. */
export const sideOf = (edge: Edge): Side => (edge === "left" || edge === "right" ? "width" : "height");
/** The Placement field that runs along this side. */
export const axisOf = (side: Side): "x" | "y" => (side === "width" ? "x" : "y");

// ---- Orientation (spec 6.6) ----

const turned = (o: Orientation) => o.quarterTurns % 2 === 1;

function turnRectRight(r: PixelRect, height: number): PixelRect {
  return { x: height - r.y - r.height, y: r.x, width: r.height, height: r.width };
}

const mirrorRect = (r: PixelRect, width: number): PixelRect => ({ ...r, x: width - r.x - r.width });

/** A rect of the Source Image as it lies after Orientation. */
function orientRect(rect: PixelRect, source: Size, o: Orientation): PixelRect {
  let r = rect;
  let { width, height } = source;
  for (let i = 0; i < o.quarterTurns; i++) {
    r = turnRectRight(r, height);
    [width, height] = [height, width];
  }
  return o.mirrored ? mirrorRect(r, width) : r;
}

function orientedSize(image: ImageInfo, o: Orientation): Size {
  return turned(o) ? { width: image.height, height: image.width } : { width: image.width, height: image.height };
}

// ---- Content: what is drawn ----

/** What Trim keeps of the shown frame, after Orientation. */
export function trimBox(image: ImageInfo, r: Recipe): PixelRect {
  return orientRect(image.trimBoxes[r.frame], image, r.orientation);
}

/**
 * Whether Trim has anything to cut off. Remove background makes see-through edges of its own, unless the result is
 * known to fill the whole image.
 */
export function canTrim(image: ImageInfo, r: Recipe): boolean {
  const box = image.trimBoxes[r.frame];
  if (box.width !== image.width || box.height !== image.height) return true;
  if (!r.removeBackground) return false;
  const cut = image.cuts?.get(toolsKey(image, r));
  if (!cut) return true;
  const [{ width, height }, times] = [sourceRect(image, r), timesLarger(image, r)];
  return cut.width !== width * times || cut.height !== height * times;
}

/** What stands beside the Trim button: why it can't do anything, else nothing (spec 6.5). */
export function trimNote(image: ImageInfo, r: Recipe): string {
  if (r.crop) return "Off while cropped";
  return canTrim(image, r) ? "" : "Nothing to trim";
}

/** The part of the turned Source Image that is used: the Crop, else the Trim box, else all of it. */
export function sourceRect(image: ImageInfo, r: Recipe): PixelRect {
  if (r.crop) return r.crop;
  if (r.trim) return trimBox(image, r);
  return { x: 0, y: 0, ...orientedSize(image, r.orientation) };
}

/** How much Enhance enlarges the image; 1 without it. */
export const timesLarger = (image: ImageInfo, r: Recipe) => enhanceTimes(r.enhance, sourceRect(image, r), r.output);

/** Everything that decides what the tools make. */
export function toolsKey(image: ImageInfo, r: Recipe): string {
  const { quarterTurns, mirrored } = r.orientation;
  const { x, y, width, height } = sourceRect(image, r);
  const cutOut = r.removeBackground && [r.removeBackground.keepText, r.removeBackground.edge];
  return JSON.stringify([r.frame, quarterTurns, mirrored, x, y, width, height, timesLarger(image, r), cutOut]);
}

/** Trim runs a second time after Remove background; a Crop overrides it. */
export const trimsAfterTools = (r: Recipe) => r.removeBackground !== null && r.trim && r.crop === null;

/**
 * What is drawn, in pixels of the turned Source Image after Enhance, so 100% Scale is these pixels. Until the
 * tools have run for this Recipe, as if Remove background had kept everything.
 */
export function contentRect(image: ImageInfo, r: Recipe): PixelRect {
  const times = timesLarger(image, r);
  const { x, y, width, height } = sourceRect(image, r);
  const all = { x: x * times, y: y * times, width: width * times, height: height * times };
  const cut = trimsAfterTools(r) ? image.cuts?.get(toolsKey(image, r)) : undefined;
  return cut ? { ...cut, x: all.x + cut.x, y: all.y + cut.y } : all;
}

/** Whole pixels, at least 1. The same rule as `drawn_size` in src-tauri/src/pipeline.rs. */
export function drawnSize(image: ImageInfo, r: Recipe): Size {
  const side = (s: number) => Math.max(1, Math.round((s * r.placement.scalePercent) / 100));
  const { width, height } = contentRect(image, r);
  return { width: side(width), height: side(height) };
}

/** Moves the content by whole Canvas pixels. */
export const move = (r: Recipe, dx: number, dy: number): Recipe =>
  dx || dy ? { ...r, placement: { ...r.placement, x: r.placement.x + dx, y: r.placement.y + dy } } : r;

export function placedAt(r: Recipe, x: number, y: number): Recipe {
  // `+ 0` turns a rounded -0 into 0.
  return { ...r, placement: { ...r.placement, x: Math.round(x) + 0, y: Math.round(y) + 0 } };
}

export function centred(image: ImageInfo, r: Recipe): Recipe {
  const d = drawnSize(image, r);
  return placedAt(r, Math.floor((r.canvas.width - d.width) / 2), Math.floor((r.canvas.height - d.height) / 2));
}

/**
 * `next` with the content as far off its centred place as `before` had it. It depends only on the two states,
 * not on the steps between them, and it agrees with the Center button.
 */
function keepCentre(image: ImageInfo, before: Recipe, next: Recipe): Recipe {
  const [a, b] = [centred(image, before).placement, centred(image, next).placement];
  return move(next, b.x - a.x, b.y - a.y);
}

/** A number typed into the X ("width") or Y box: at least 1 px of the content stays on the Canvas. Drags and nudges are free. */
export function withTypedPosition(image: ImageInfo, r: Recipe, side: Side, value: number): Recipe {
  const at = { ...r.placement, [axisOf(side)]: clamp(value, 1 - drawnSize(image, r)[side], r.canvas[side] - 1) };
  return placedAt(r, at.x, at.y);
}

/** How far the content hangs past each Canvas edge, clockwise from the top; 0 means inside. */
export function overhang(image: ImageInfo, r: Recipe): Record<Edge, number> {
  const d = drawnSize(image, r);
  const { x, y } = r.placement;
  return {
    top: Math.max(0, -y),
    right: Math.max(0, x + d.width - r.canvas.width),
    bottom: Math.max(0, y + d.height - r.canvas.height),
    left: Math.max(0, -x),
  };
}

// ---- Size (spec 6.2) ----

function scaledTo(r: Recipe, scalePercent: number): Recipe {
  return { ...r, placement: { ...r.placement, scalePercent: clamp(scalePercent, MIN_SCALE, MAX_SCALE) } };
}

/** Changes Scale and keeps the content's centre where it is. */
export function withScale(image: ImageInfo, r: Recipe, scalePercent: number): Recipe {
  return keepCentre(image, r, scaledTo(r, scalePercent));
}

/** Changes Scale so that the drawn `side` is `px`; the other side follows. */
export function withDrawnSide(image: ImageInfo, r: Recipe, side: Side, px: number): Recipe {
  return withScale(image, r, (px / contentRect(image, r)[side]) * 100);
}

function coverage(image: ImageInfo, r: Recipe) {
  const c = contentRect(image, r);
  return [r.canvas.width / c.width, r.canvas.height / c.height].map((k) => k * 100);
}

/**
 * Of the two Scales that exactly cover a Canvas side, the larger if nothing hangs off at it, else the smaller; up
 * to 100%, centred. Drawn sizes are whole pixels, so the larger one can round the other side down to inside the
 * Canvas. The proportions decide: 1000×200 on a 512×100 Canvas is 500×100.
 */
export function fitted(image: ImageInfo, r: Recipe): Recipe {
  const [less, more] = coverage(image, r).sort((a, b) => a - b);
  const larger = scaledTo(r, more);
  const { width, height } = drawnSize(image, larger);
  return centred(image, width <= r.canvas.width && height <= r.canvas.height ? larger : scaledTo(r, less));
}

/** Covers the Canvas, but never past 100%, centred. */
export const filled = (image: ImageInfo, r: Recipe) => centred(image, scaledTo(r, Math.max(...coverage(image, r))));

// ---- Canvas (spec 6.1) ----

/** The Canvas gets another size around its own centre, so the content keeps its place relative to that. */
function resizedAround(image: ImageInfo, r: Recipe, canvas: CanvasSize): Recipe {
  return keepCentre(image, r, { ...r, canvas });
}

const wholeSide = (px: number) => clamp(Math.round(px), 1, STICKER_SIDE);

export const withCanvasSide = (image: ImageInfo, r: Recipe, side: Side, px: number) =>
  resizedAround(image, r, { ...r.canvas, [side]: wholeSide(px) });

export const squareCanvas = (image: ImageInfo, r: Recipe) => resizedAround(image, r, CANVAS_FOR.sticker);

/** Dragging one edge: the content stays where it is relative to the opposite edge. */
export function withDraggedEdge(r: Recipe, edge: Edge, px: number): Recipe {
  const side = sideOf(edge);
  const size = wholeSide(px);
  const grown = size - r.canvas[side];
  const next = { ...r, canvas: { ...r.canvas, [side]: size } };
  return move(next, edge === "left" ? grown : 0, edge === "top" ? grown : 0);
}

/**
 * The side held at 512. A Canvas that isn't square says so itself; for 512×512 it is whichever was
 * locked last (spec 6.1).
 */
export function lockedSide(canvas: CanvasSize, last: Side): Side {
  if (canvas.width === canvas.height) return last;
  return canvas.width > canvas.height ? "width" : "height";
}

/** Shrinks the side that isn't 512 to the visible content; `null` when that changes nothing. */
export function shrunkToContent(image: ImageInfo, r: Recipe, locked: Side): Recipe | null {
  if (r.output === "packIcon") return null;
  const d = drawnSize(image, r);
  const span = (side: Side) => {
    const at = r.placement[axisOf(side)];
    const from = Math.max(0, at);
    return { from, size: Math.min(r.canvas[side], at + d[side]) - from };
  };
  const [width, height] = [span("width"), span("height")];
  if (width.size <= 0 || height.size <= 0) return null;
  // Both sides of a 512×512 Canvas qualify: take the one with more empty space.
  const square = r.canvas.width === r.canvas.height;
  const side = square && width.size !== height.size ? (width.size < height.size ? "width" : "height") : otherSide(locked);
  const { from, size } = side === "width" ? width : height;
  if (size === r.canvas[side]) return null;
  return move({ ...r, canvas: { ...r.canvas, [side]: size } }, side === "width" ? -from : 0, side === "height" ? -from : 0);
}

/** The other output with the edits kept: its own Canvas, the content the same way off its centre. */
export const withOutput = (image: ImageInfo, r: Recipe, output: Output): Recipe => ({
  ...resizedAround(image, r, CANVAS_FOR[output]),
  output,
});

// ---- Tools ----

/** Moves the content so that the pixels both rects show stay where they are. */
function keepPixelsStill(from: PixelRect, to: PixelRect, next: Recipe): Recipe {
  const k = next.placement.scalePercent / 100;
  return move(next, Math.round((to.x - from.x) * k), Math.round((to.y - from.y) * k));
}

/** Trim on or off; the visible pixels don't move. */
export function withTrim(image: ImageInfo, r: Recipe, trim: boolean): Recipe {
  const next = { ...r, trim };
  return keepPixelsStill(contentRect(image, r), contentRect(image, next), next);
}

/** Remove background on, with these values, or off (`null`); the pixels that stay don't move. */
export function withRemoveBackground(image: ImageInfo, r: Recipe, removeBackground: RemoveBackground | null): Recipe {
  const next = { ...r, removeBackground };
  return keepPixelsStill(contentRect(image, r), contentRect(image, next), next);
}

/**
 * Another frame, every edit kept (spec 4.4). With Remove background on, each frame is cut to a box of its own, so
 * the Placement follows the box and the pixels don't move. Each box's corner is rounded by itself, not the distance
 * between two, so stepping through the frames and back never drifts.
 */
export function withFrame(image: ImageInfo, r: Recipe, frame: number): Recipe {
  const next = { ...r, frame };
  if (!r.removeBackground) return next;
  const [from, to] = [contentRect(image, r), contentRect(image, next)];
  const on = (v: number) => Math.round((v * r.placement.scalePercent) / 100);
  return move(next, on(to.x) - on(from.x), on(to.y) - on(from.y));
}

/**
 * `next` with an Enhance its size allows. When the image is enlarged by another factor than in `before`, its
 * pixels are new ones, which count as 100%, so the content is Fit (spec 6.8).
 */
export function withEnhanceSettled(image: ImageInfo, before: Recipe, next: Recipe): Recipe {
  const enhance = validEnhance(next.enhance, sourceRect(image, next), next.output);
  const settled = enhance === next.enhance ? next : { ...next, enhance };
  return timesLarger(image, before) === timesLarger(image, settled) ? settled : fitted(image, settled);
}

/** The drawn content on the Canvas, in Canvas pixels. It bounds the crop box. */
export function drawnRect(image: ImageInfo, r: Recipe): PixelRect {
  return { x: r.placement.x, y: r.placement.y, ...drawnSize(image, r) };
}

/** The crop box as react-image-crop wants it: in screen pixels from the content's top-left corner. */
export function boxToScreen(box: PixelRect, content: PixelRect, zoom: number): PixelRect {
  return { x: (box.x - content.x) * zoom, y: (box.y - content.y) * zoom, width: box.width * zoom, height: box.height * zoom };
}

/**
 * The library's box back in whole Canvas pixels, inside the content and at least 1 × 1. Each edge is rounded
 * by itself, so dragging one side never moves the opposite one.
 */
export function boxFromScreen(crop: PixelRect, content: PixelRect, zoom: number): PixelRect {
  // Float noise around a half would otherwise change the size of a box that is only being moved.
  const edge = (v: number) => Math.round(Math.round((v / zoom) * 1e6) / 1e6);
  const span = (at: number, size: number, from: number, room: number) => {
    const start = clamp(from + edge(at), from, from + room - 1);
    return { start, length: clamp(from + edge(at + size), start + 1, from + room) - start };
  };
  const h = span(crop.x, crop.width, content.x, content.width);
  const v = span(crop.y, crop.height, content.y, content.height);
  return { x: h.start, y: v.start, width: h.length, height: v.length };
}

/** Crops to `box` (whole Canvas pixels, inside the drawn content). Keeps Scale; the box stays in place (spec 6.4). */
export function cropped(image: ImageInfo, r: Recipe, box: PixelRect): Recipe {
  const [c, source, times] = [contentRect(image, r), sourceRect(image, r), timesLarger(image, r)];
  const { x, y, scalePercent } = r.placement;
  // The length is mapped by itself, so the drawn Crop is exactly the box's size: rounding both ends could
  // lose a pixel below 100%. Drawn sizes are rounded, so both are kept inside the content.
  const span = (boxFrom: number, boxSize: number, at: number, drawnFrom: number, from: number, size: number) => {
    const length = clamp(Math.round((boxSize * 100) / scalePercent / times), 1, size);
    const start = Math.round((((boxFrom - at) * 100) / scalePercent + drawnFrom) / times);
    return { start: clamp(start, from, from + size - length), length };
  };
  const h = span(box.x, box.width, x, c.x, source.x, source.width);
  const v = span(box.y, box.height, y, c.y, source.y, source.height);
  const next = { ...r, crop: { x: h.start, y: v.start, width: h.length, height: v.length } };
  // An enhanced image can only be cropped at every 2nd to 16th of its pixels, so the box's own corner may be off.
  return times === 1 ? placedAt(next, box.x, box.y) : keepPixelsStill(c, contentRect(image, next), next);
}

/** Removes the Crop; what it hid comes back around the visible pixels, which don't move. */
export function uncropped(image: ImageInfo, r: Recipe): Recipe {
  if (!r.crop) return r;
  const next = { ...r, crop: null };
  return keepPixelsStill(contentRect(image, r), contentRect(image, next), next);
}

export type Turn = "left" | "right" | "flipHorizontal" | "flipVertical";

/**
 * What each turn does: the quarter turns it adds, whether it mirrors, and where it takes a rect of the turned
 * image of the given size.
 */
const TURN: Record<Turn, { turns: number; mirrors: boolean; rect: (r: PixelRect, size: Size) => PixelRect }> = {
  left: { turns: 3, mirrors: false, rect: (r, { width }) => ({ x: r.y, y: width - r.x - r.width, width: r.height, height: r.width }) },
  right: { turns: 1, mirrors: false, rect: (r, { height }) => turnRectRight(r, height) },
  flipHorizontal: { turns: 0, mirrors: true, rect: (r, { width }) => mirrorRect(r, width) },
  flipVertical: { turns: 2, mirrors: true, rect: (r, { height }) => ({ ...r, y: height - r.y - r.height }) },
};

/** Quarter turns come first and the mirror second, so a mirrored image turns the other way round. */
function turnedOrientation({ quarterTurns, mirrored }: Orientation, turn: Turn): Orientation {
  const { turns, mirrors } = TURN[turn];
  return { quarterTurns: (quarterTurns + (mirrored ? 4 - turns : turns)) % 4, mirrored: mirrored !== mirrors };
}

/** Turns or flips the image with its Crop. The content keeps its centre and Scale; the Canvas stays (spec 6.6). */
export function turnedImage(image: ImageInfo, r: Recipe, turn: Turn): Recipe {
  const next: Recipe = {
    ...r,
    orientation: turnedOrientation(r.orientation, turn),
    crop: r.crop && TURN[turn].rect(r.crop, orientedSize(image, r.orientation)),
  };
  return keepCentre(image, r, next);
}

/** Manual: the untouched Source Image at 100% on a full Canvas, centred (spec 3). */
export function untouched(image: ImageInfo, r: Recipe): Recipe {
  const placement: Placement = { scalePercent: 100, x: 0, y: 0 };
  return centred(image, {
    output: r.output,
    frame: 0,
    orientation: { quarterTurns: 0, mirrored: false },
    crop: null,
    enhance: { on: false, factor: "suggested" },
    removeBackground: null,
    trim: false,
    canvas: CANVAS_FOR[r.output],
    placement,
  });
}
