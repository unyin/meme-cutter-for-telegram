// The Recipe the editor tests start from.
import type { Recipe } from "@/bindings/Recipe";

export const recipe: Recipe = {
  output: "sticker",
  frame: 0,
  orientation: { quarterTurns: 0, mirrored: false },
  crop: null,
  enhance: { on: false, factor: "suggested" },
  removeBackground: null,
  trim: false,
  canvas: { width: 512, height: 512 },
  placement: { scalePercent: 100, x: 0, y: 0 },
};
