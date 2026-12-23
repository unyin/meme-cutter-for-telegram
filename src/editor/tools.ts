// The Mac tools as the webview sees them (spec 6.7–6.9): what works here, running them, the model download.
import { Channel, invoke } from "@tauri-apps/api/core";
import type { PixelRect } from "@/bindings/PixelRect";
import type { Recipe } from "@/bindings/Recipe";
import type { Tools } from "@/bindings/Tools";
import { useEditor } from "./store";

/** The same texts as in src-tauri/src/tools.rs. */
export const NO_SUBJECT = "No subject found";
export const ENHANCE_FAILED = "Enhance failed";

/** Longer than any run once text recognition is ready, so the notice shows only while macOS prepares it. */
const SLOW_MS = 1500;

/** Runs the Recipe's tools. Gives what Trim keeps of the result, in its pixels. */
export async function runTools(imageId: number, recipe: Recipe): Promise<PixelRect> {
  const { setNotice } = useEditor.getState();
  const notice = { kind: "note", text: "Preparing text recognition (first time only)" } as const;
  const slow = recipe.removeBackground?.keepText ? setTimeout(() => setNotice(notice), SLOW_MS) : undefined;
  try {
    return await invoke<PixelRect>("run_tools", { imageId, recipe });
  } finally {
    clearTimeout(slow);
    if (useEditor.getState().notice === notice) setNotice(null);
  }
}

export const askForTools = () => invoke<Tools>("tools").then(useEditor.getState().setTools);

let downloading = false;

/** Fetches the Enhance model beside everything else. Turning Enhance on again after a failure tries again. */
export async function downloadModel() {
  if (downloading) return;
  downloading = true;
  const { setNotice, setTools } = useEditor.getState();
  const progress = new Channel<number>();
  progress.onmessage = (share) => downloading && setNotice({ kind: "note", text: `Downloading the Enhance model: ${Math.round(share * 100)}%` });
  try {
    await invoke("download_enhance_model", { progress });
    setTools(await invoke<Tools>("tools"));
    downloading = false;
    setNotice({ kind: "note", text: "Enhance is ready. You can turn it on now." });
  } catch (e) {
    downloading = false;
    setNotice({ kind: "error", text: `The Enhance model could not be downloaded: ${e}` });
  }
}
