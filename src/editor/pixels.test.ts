import { expect, test } from "bun:test";
import type { Recipe } from "@/bindings/Recipe";
import { pixelKey, renderTarget, shapeKey } from "./pixels";
import { recipe } from "./recipe.fixture";

const solid = { id: 1, width: 40, height: 40, trimBoxes: [{ x: 0, y: 0, width: 40, height: 40 }] };
const edged = { ...solid, trimBoxes: [{ x: 5, y: 5, width: 30, height: 30 }] };
const trimmed: Recipe = { ...recipe, trim: true };
const scaled: Recipe = { ...recipe, placement: { ...recipe.placement, scalePercent: 50 } };

test("output, Canvas and Position need no new pixels; Scale alone keeps the shape", () => {
  const moved: Recipe = { ...recipe, output: "packIcon", canvas: { width: 100, height: 100 }, placement: { scalePercent: 100, x: 3, y: 4 } };
  expect(pixelKey(solid, moved)).toBe(pixelKey(solid, recipe));
  expect(shapeKey(solid, scaled)).toBe(shapeKey(solid, recipe));
  expect(pixelKey(solid, scaled)).not.toBe(pixelKey(solid, recipe));
});

test("Trim counts only when it cuts something", () => {
  expect(shapeKey(solid, trimmed)).toBe(shapeKey(solid, recipe));
  expect(shapeKey(edged, trimmed)).not.toBe(shapeKey(edged, recipe));
  const crop = { x: 0, y: 0, width: 20, height: 20 };
  expect(shapeKey(edged, { ...trimmed, crop })).toBe(shapeKey(edged, { ...recipe, crop }));
});

test("a drag renders the committed Recipe, unless it changes the pixels", () => {
  expect(renderTarget(solid, recipe, scaled)).toBe(recipe);
  const turned: Recipe = { ...recipe, orientation: { quarterTurns: 1, mirrored: false } };
  expect(renderTarget(solid, recipe, turned)).toBe(turned);
});
