// Which Mac tools work here, and fetching the Enhance model (spec 6.8–6.9): what the store has to know before a
// tool can be turned on.
import { Channel, invoke } from "@tauri-apps/api/core";
import type { Tools } from "@/bindings/Tools";
import { type Notice, useEditor } from "./store";

export const askForTools = () => invoke<Tools>("tools").then(useEditor.getState().setTools);

let downloading = false;
/** What the last download failed with, as it stands in the notice strip. */
let failure: Notice | null = null;

/** Fetches the Enhance model beside everything else. Turning Enhance on again after a failure tries again. */
export async function downloadModel() {
  if (downloading) return;
  downloading = true;
  const { notice, setNotice, setProgress, setTools } = useEditor.getState();
  // Only its own: the notes of an import stay.
  if (notice !== null && notice === failure) setNotice(null);
  const progress = new Channel<number>();
  // A last message may arrive after the answer.
  progress.onmessage = (share) => downloading && setProgress({ download: `Downloading the Enhance model: ${Math.round(share * 100)}%` });
  const ended = () => {
    downloading = false;
    setProgress({ download: undefined });
  };
  try {
    await invoke("download_enhance_model", { progress });
    setTools(await invoke<Tools>("tools"));
    ended();
    setNotice({ kind: "note", text: "Enhance is ready. You can turn it on now." });
  } catch (e) {
    ended();
    failure = { kind: "error", text: `The Enhance model could not be downloaded: ${e}` };
    setNotice(failure);
  }
}
