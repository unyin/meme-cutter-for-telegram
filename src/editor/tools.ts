// Running the Mac tools as the webview sees it (spec 6.7–6.8). Nothing here knows the store: it is handed what
// it needs.
import { invoke } from "@tauri-apps/api/core";
import type { Recipe } from "@/bindings/Recipe";
import type { ToolsAnswer } from "@/bindings/ToolsAnswer";

/** The notice texts for what an import and `run_tools` can come to (spec 7). */
export const NO_SUBJECT = "No subject found";
export const ENHANCE_FAILED = "Enhance failed";
export const PREPARING = "Preparing text recognition (first time only)";

/** Warm runs take up to 1.8 s, so this shows only while macOS prepares text recognition (30–53 s, once). */
const SLOW_MS = 3000;

/** Runs the Recipe's tools. `preparing` gets the text to show while a run takes long, and `undefined` when it ends. */
export async function runTools(imageId: number, recipe: Recipe, preparing: (text?: string) => void): Promise<ToolsAnswer> {
  const slow = recipe.removeBackground?.keepText ? setTimeout(preparing, SLOW_MS, PREPARING) : undefined;
  try {
    return await invoke<ToolsAnswer>("run_tools", { imageId, recipe });
  } finally {
    clearTimeout(slow);
    preparing(undefined);
  }
}
