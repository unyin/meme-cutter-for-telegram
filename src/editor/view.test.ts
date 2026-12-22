import { expect, test } from "bun:test";
import { withDraggedEdge } from "./geometry";
import type { Recipe } from "@/bindings/Recipe";
import { canvasOrigin, type Drawn, fitView, keepContentStill, stepZoom, withinReach, zoomTo } from "./view";

const viewport = { width: 960, height: 700 };
const square = { width: 512, height: 512 };

test("Fit shows the whole Canvas: whole steps from 100% up, any zoom below", () => {
  expect(fitView(viewport, square).zoom).toBe(1);
  expect(fitView(viewport, { width: 100, height: 100 }).zoom).toBe(6);
  expect(fitView({ width: 640, height: 400 }, square).zoom).toBeCloseTo(352 / 512);
  expect(fitView({ width: 9000, height: 9000 }, { width: 100, height: 100 }).zoom).toBe(8);
  expect(fitView({ width: 100, height: 60 }, square).zoom).toBe(0.25);
});

test("zooming keeps what is under the pointer there, and stays within 25% to 800%", () => {
  const view = { zoom: 1.3, x: 40, y: -25 };
  const at = { x: 120, y: 77 };
  // The Canvas point under the pointer, measured from the Canvas centre.
  const under = (v: typeof view) => [(at.x - v.x) / v.zoom, (at.y - v.y) / v.zoom];
  const next = zoomTo(view, 2.9, at);
  under(next).forEach((v, i) => expect(v).toBeCloseTo(under(view)[i]));
  expect(zoomTo(view, 99).zoom).toBe(8);
  expect(zoomTo(view, 0.01).zoom).toBe(0.25);
});

test("Zoom In and Out go to the next step, also from between two", () => {
  expect([stepZoom(1, "in"), stepZoom(1, "out")]).toEqual([1.5, 0.67]);
  expect([stepZoom(1.2, "in"), stepZoom(1.2, "out")]).toEqual([1.5, 1]);
  expect([stepZoom(8, "in"), stepZoom(0.25, "out")]).toEqual([8, 0.25]);
});

test("the Canvas can't be panned out of sight", () => {
  expect(withinReach({ zoom: 1, x: 5000, y: -5000 }, viewport, square)).toEqual({ zoom: 1, x: 688, y: -558 });
  expect(withinReach({ zoom: 1, x: 10, y: 20 }, viewport, square)).toEqual({ zoom: 1, x: 10, y: 20 });
});

test("dragging any Canvas edge leaves the content on the same screen pixels", () => {
  const content = { width: 300, height: 201 };
  const before = { canvas: square, placement: { scalePercent: 100, x: 31, y: 47 } } as Recipe;
  const drawn = (r: Recipe): Drawn => ({ canvas: r.canvas, centre: { x: r.placement.x + content.width / 2, y: r.placement.y + content.height / 2 } });
  for (const zoom of [1, 2, 0.5]) {
    const view = { zoom, x: 12, y: -9 };
    const onScreen = (r: Recipe, v: typeof view) => {
      const o = canvasOrigin(v, viewport, r.canvas);
      return [o.x + r.placement.x * zoom, o.y + r.placement.y * zoom];
    };
    for (const edge of ["top", "right", "bottom", "left"] as const) {
      const after = withDraggedEdge(before, edge, 301);
      const kept = keepContentStill(view, drawn(before), drawn(after));
      onScreen(after, kept).forEach((v, i) => expect(Math.abs(v - onScreen(before, view)[i])).toBeLessThanOrEqual(zoom < 1 ? 1 : 0));
    }
  }
});
