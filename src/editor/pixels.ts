// The webview end of "RGBA over IPC" (spec 13.4): Rust sends the content at its drawn size as raw
// straight RGBA; it goes into ImageData on a canvas that Konva draws. No PNG round trip.
import { invoke } from "@tauri-apps/api/core";
import type { Recipe } from "@/bindings/Recipe";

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
