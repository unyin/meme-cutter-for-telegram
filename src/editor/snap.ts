// Snapping while dragging (spec 6.1, 6.3; GLOSSARY: Snap). Off unless a modifier key is held.
// `distance` is in Canvas pixels here; the caller turns the setting's screen pixels into them.
import type { CanvasSize } from "@/bindings/CanvasSize";
import type { PixelRect } from "@/bindings/PixelRect";

/** Guide lines to draw, in Canvas pixels: `x` are vertical lines, `y` horizontal ones. */
export type Guides = { x: number[]; y: number[] };
export const NO_GUIDES: Guides = { x: [], y: [] };

/** A position that catches, and the line shown when it does. */
type Target = { at: number; guide: number };

function nearest(v: number, targets: Target[], distance: number): Target | null {
  const near = targets.filter((t) => Math.abs(t.at - v) <= distance);
  return near.length ? near.reduce((a, b) => (Math.abs(b.at - v) < Math.abs(a.at - v) ? b : a)) : null;
}

const edges = (canvas: number, content: number): Target[] => [{ at: 0, guide: 0 }, { at: canvas - content, guide: canvas }];
const centre = (canvas: number, content: number): Target => ({ at: (canvas - content) / 2, guide: canvas / 2 });

/**
 * Where content dragged to `content` lands, in whole pixels.
 * Shift: its edges on the Canvas edges. Alt: its centrelines on the Canvas centrelines. Both: the midpoint
 * of one edge on the midpoint of the matching Canvas edge, so coming near an edge also centres along it.
 */
export function snapContent(content: PixelRect, canvas: CanvasSize, keys: { shift: boolean; alt: boolean }, distance: number) {
  const [xEdges, yEdges] = [edges(canvas.width, content.width), edges(canvas.height, content.height)];
  const [xCentre, yCentre] = [centre(canvas.width, content.width), centre(canvas.height, content.height)];
  let x: Target | null = null;
  let y: Target | null = null;
  if (keys.shift && keys.alt) {
    const [nearX, nearY] = [nearest(content.x, xEdges, distance), nearest(content.y, yEdges, distance)];
    const xWins = nearX && (!nearY || Math.abs(nearX.at - content.x) < Math.abs(nearY.at - content.y));
    if (xWins) [x, y] = [nearX, yCentre];
    else if (nearY) [x, y] = [xCentre, nearY];
  } else if (keys.shift) {
    [x, y] = [nearest(content.x, xEdges, distance), nearest(content.y, yEdges, distance)];
  } else if (keys.alt) {
    [x, y] = [nearest(content.x, [xCentre], distance), nearest(content.y, [yCentre], distance)];
  }
  return {
    // Rounded down like every other centring, so a snap and the Center button agree.
    x: x ? Math.floor(x.at) : Math.round(content.x),
    y: y ? Math.floor(y.at) : Math.round(content.y),
    guides: { x: x ? [x.guide] : [], y: y ? [y.guide] : [] } satisfies Guides,
  };
}

/**
 * Where a dragged Canvas edge lands: on one of the content's edges when `on` and near enough. `reach` is how
 * far the edge can go; an image edge outside it is no target, or the guide would show where there is none.
 */
export function snapEdge(at: number, contentEdges: [number, number], reach: [number, number], on: boolean, distance: number) {
  const targets = contentEdges.filter((e) => e >= reach[0] && e <= reach[1]).map((e) => ({ at: e, guide: e }));
  const hit = on ? nearest(at, targets, distance) : null;
  return { at: hit ? hit.at : Math.round(at), snapped: hit !== null };
}
