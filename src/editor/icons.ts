// The symbols Lucide lacks, drawn on its 24-unit grid so they match its icons (TKT-54, TKT-55).
import { createLucideIcon } from "lucide-react";

const canvas = { x: 3, y: 3, width: 18, height: 18, rx: 2 };
const solid = { fill: "currentColor", stroke: "none" };

// If these two don't work out, the user's second choice is Lucide's Minimize for Fit and Maximize for Fill.
/** The image inside the Canvas, touching two sides. */
export const FitIcon = createLucideIcon("fit", [
  ["rect", { ...canvas, key: "canvas" }],
  ["rect", { x: 4, y: 8, width: 16, height: 8, ...solid, key: "image" }],
]);
/** The image covering the Canvas and running past two sides; the gaps are one pixel at button size. */
export const FillIcon = createLucideIcon("fill", [
  ["rect", { x: 0, y: 5.7, width: 3.2, height: 12.6, ...solid, opacity: 0.55, key: "left" }],
  ["rect", { x: 20.8, y: 5.7, width: 3.2, height: 12.6, ...solid, opacity: 0.55, key: "right" }],
  ["rect", { x: 5, y: 3, width: 14, height: 18, rx: 2, key: "canvas" }],
  ["rect", { x: 7.7, y: 5.7, width: 8.6, height: 12.6, ...solid, key: "image" }],
]);

/** Lucide's ZoomIn and ZoomOut with a 1 in the glass, as in Apple's Preview. */
export const ZoomActualIcon = createLucideIcon("zoom-actual", [
  ["circle", { cx: 11, cy: 11, r: 8, key: "glass" }],
  ["path", { d: "m21 21-4.35-4.35", key: "handle" }],
  ["path", { d: "M9.5 8.8 11.5 7.5v7", key: "one" }],
]);

/** A rectangle with a two-way arrow along its longer side: on top for the width, on the left for the height. */
export const SIDE_ICON = {
  width: createLucideIcon("side-width", [
    ["path", { d: "M6 3 3 6l3 3M18 3l3 3-3 3M3 6h18", key: "arrow" }],
    ["rect", { x: 3, y: 13, width: 18, height: 8, rx: 1.5, key: "side" }],
  ]),
  height: createLucideIcon("side-height", [
    ["path", { d: "M3 18l3 3 3-3M3 6l3-3 3 3M6 21V3", key: "arrow" }],
    ["rect", { x: 13, y: 3, width: 8, height: 18, rx: 1.5, key: "side" }],
  ]),
};
