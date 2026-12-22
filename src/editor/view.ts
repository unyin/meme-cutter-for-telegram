// View zoom and pan (spec 5.2). Never part of the Recipe or its history.
import type { CanvasSize } from "@/bindings/CanvasSize";
import { clamp } from "./geometry";

export type Point = { x: number; y: number };
export type Viewport = { width: number; height: number };

/** `x`, `y`: how far the Canvas centre is from the middle of the viewport, in screen pixels. */
export type View = { zoom: number } & Point;

export const MIN_ZOOM = 0.25;
export const MAX_ZOOM = 8;
/** Room around the Canvas at Fit, for the edge handles. */
const MARGIN = 24;
/** At least this much of the Canvas stays in sight. */
const KEEP_VISIBLE = 48;
const STEPS = [0.25, 0.33, 0.5, 0.67, 1, 1.5, 2, 3, 4, 6, 8];

const clampZoom = (zoom: number) => clamp(zoom, MIN_ZOOM, MAX_ZOOM);

/**
 * The whole Canvas, centred. From 100% up only whole steps, because hard pixels at, say, 117% would come
 * out with uneven widths.
 */
export function fitView(viewport: Viewport, canvas: CanvasSize): View {
  const zoom = Math.min((viewport.width - 2 * MARGIN) / canvas.width, (viewport.height - 2 * MARGIN) / canvas.height);
  return { zoom: clampZoom(zoom >= 1 ? Math.floor(zoom) : zoom), x: 0, y: 0 };
}

export const pan = (view: View, dx: number, dy: number): View => ({ ...view, x: view.x + dx, y: view.y + dy });

/** The same view, moved back if the Canvas would be out of sight. */
export function withinReach(view: View, viewport: Viewport, canvas: CanvasSize): View {
  const limit = (room: number, side: number) => Math.max(0, (room + side * view.zoom) / 2 - KEEP_VISIBLE);
  const [mx, my] = [limit(viewport.width, canvas.width), limit(viewport.height, canvas.height)];
  return { ...view, x: clamp(view.x, -mx, mx), y: clamp(view.y, -my, my) };
}

/** Zooms so that what is under `at` (screen pixels from the middle of the viewport) stays under it. */
export function zoomTo(view: View, zoom: number, at: Point = { x: 0, y: 0 }): View {
  const next = clampZoom(zoom);
  const k = next / view.zoom;
  return { zoom: next, x: at.x - (at.x - view.x) * k, y: at.y - (at.y - view.y) * k };
}

/** The next step above or below the current zoom. */
export function stepZoom(zoom: number, direction: "in" | "out"): number {
  // A hair of tolerance, so a zoom that is already on a step moves on to the next one.
  return direction === "in"
    ? (STEPS.find((s) => s > zoom * 1.001) ?? MAX_ZOOM)
    : ([...STEPS].reverse().find((s) => s < zoom / 1.001) ?? MIN_ZOOM);
}

/** Where the Canvas's top-left corner is drawn, in whole screen pixels from the viewport's top-left. */
export function canvasOrigin(view: View, viewport: Viewport, canvas: CanvasSize): Point {
  return {
    x: Math.round(viewport.width / 2 + view.x - (canvas.width * view.zoom) / 2),
    y: Math.round(viewport.height / 2 + view.y - (canvas.height * view.zoom) / 2),
  };
}

/** What `keepContentStill` compares: the Canvas and the middle of the content on it, in Canvas pixels. */
export type Drawn = { canvas: CanvasSize; centre: Point };

/**
 * The view that leaves the content where it is on screen when the Canvas around it changes size
 * (the whole-UI rule in spec 5: the main content stays still).
 */
export function keepContentStill(view: View, before: Drawn, after: Drawn): View {
  const offset = (d: Drawn): Point => ({ x: d.centre.x - d.canvas.width / 2, y: d.centre.y - d.canvas.height / 2 });
  const [a, b] = [offset(before), offset(after)];
  return { ...view, x: view.x + (a.x - b.x) * view.zoom, y: view.y + (a.y - b.y) * view.zoom };
}
