// The webview end of "RGBA over IPC" (spec 13.4): Rust sends the content at its drawn size as raw
// straight RGBA; it goes into ImageData on a canvas that Konva draws. No PNG round trip.
// It also decides which Recipe changes need new pixels.
import { invoke } from "@tauri-apps/api/core";
import type { OpenedImage } from "@/bindings/OpenedImage";
import type { Recipe } from "@/bindings/Recipe";
import { canTrim, type ImageInfo } from "./geometry";

type Image = ImageInfo & Pick<OpenedImage, "id">;

/**
 * What of the Recipe changes pixels, but for the Scale: with only that different, a bitmap can be stretched.
 * The output, Canvas and Placement don't, and Trim only when it cuts something (a Crop overrides it).
 */
export function shapeKey(image: Image, r: Recipe): string {
  const { output: _output, canvas: _canvas, placement: _placement, ...rest } = r;
  return JSON.stringify({ imageId: image.id, ...rest, trim: r.trim && !r.crop && canTrim(image, r) });
}

/** Only these fields need a new bitmap; moving the content or resizing the Canvas never does. */
export const pixelKey = (image: Image, r: Recipe) => `${shapeKey(image, r)} ${r.placement.scalePercent}`;

/**
 * The Recipe to render while `wanted` is on screen. They differ during a drag: then it is the committed one,
 * so a render still on the way isn't cancelled and the Size slider asks for its final Scale only on release.
 * A drag that changes other pixels (the Frame slider) renders what it shows.
 */
export function renderTarget(image: Image, committed: Recipe, wanted: Recipe): Recipe {
  return shapeKey(image, wanted) === shapeKey(image, committed) ? committed : wanted;
}

/** The error a job answers with when a newer request replaced it on the worker. */
export const SUPERSEDED = "superseded";

/** Decodes the `render` reply: u32 width, u32 height (little-endian), then width × height × 4 bytes. */
export function bitmapFromReply(reply: ArrayBuffer): HTMLCanvasElement {
  const header = new DataView(reply, 0, 8);
  const width = header.getUint32(0, true);
  const height = header.getUint32(4, true);
  const pixels = new Uint8ClampedArray(reply, 8, width * height * 4);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  canvas.getContext("2d")!.putImageData(new ImageData(pixels, width, height), 0, 0);
  return canvas;
}

let latest = 0;

/**
 * Renders the Recipe in Rust, for the image it belongs to. Resolves with the bitmap, or with `null` when a newer render was asked
 * for meanwhile (the worker drops stale jobs, and a reply that arrives late is ignored here too).
 */
export async function renderRecipe(imageId: number, recipe: Recipe): Promise<HTMLCanvasElement | null> {
  const ticket = ++latest;
  try {
    const reply = await invoke<ArrayBuffer>("render", { imageId, recipe });
    return ticket === latest ? bitmapFromReply(reply) : null;
  } catch (e) {
    if (e === SUPERSEDED) return null;
    throw e;
  }
}
