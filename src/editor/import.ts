// Every way an image gets in (spec 4.1): drop, Open…, paste. All of them end in `replaceImage`, which asks
// 'Discard changes?' first and leaves the open image alone when anything fails. An import is taken while a tool
// runs: a run that the user discards is dropped here, and Rust stops its helper.
import { useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { confirm, open } from "@tauri-apps/plugin-dialog";
import type { ClipboardContents } from "@/bindings/ClipboardContents";
import type { OpenedImage } from "@/bindings/OpenedImage";
import { downloadModel } from "./availability";
import { suggestedTimes } from "./enhance";
import { hasUnsavedEdits, useEditor } from "./store";

let busy = false;

/** Whether an import is under way, its file picker and 'Discard changes?' included. */
export const importing = () => busy;

/** Runs one import at a time; whatever arrives while one is under way, or the Save dialog is open, is ignored. */
async function oneAtATime(run: () => Promise<void>) {
  if (busy || useEditor.getState().saveOpen) return;
  busy = true;
  try {
    await run();
  } catch (e) {
    useEditor.getState().setNotice({ kind: "error", text: String(e) });
  } finally {
    busy = false;
  }
}

async function replaceImage(load: () => Promise<OpenedImage>, notes: string[] = []) {
  // Looked at after any clipboard read or file picker. A running tool is an edit in the making, and can take half a
  // minute: discarding it is asked about, not waited for.
  const state = useEditor.getState();
  if (state.run !== null || hasUnsavedEdits(state)) {
    const discard = await confirm("Your edits to the current image will be lost.", {
      title: "Discard changes?",
      kind: "warning",
      okLabel: "Discard",
      cancelLabel: "Cancel",
    });
    if (!discard) return;
  }
  const { openImage, setNotice, setLoading, abandonRun } = useEditor.getState();
  // Discarded now, not once the new image is in: what it still does must not land on the old one either.
  abandonRun();
  setLoading(true);
  const image = await load().finally(() => setLoading(false));
  openImage(image);
  const text = [...notes, ...image.notes].join(" · ");
  setNotice(text ? { kind: "note", text } : null);
  // The Suggestion would have turned Enhance on (spec 6.8).
  const { tools } = useEditor.getState();
  if (tools?.enhance === null && tools.needsDownload && suggestedTimes(image.trimBoxes[0], "sticker")) void downloadModel();
}

function openFirst(paths: string[]) {
  const notes = paths.length > 1 ? [`Opened 1 of ${paths.length}`] : [];
  return replaceImage(() => invoke<OpenedImage>("open_file", { path: paths[0] }), notes);
}

export const dropFiles = (paths: string[]) => oneAtATime(async () => {
  if (paths.length > 0) return openFirst(paths);
  // Images dragged out of a browser or a chat often carry no file.
  useEditor.getState().setNotice({ kind: "note", text: "That drag has no file in it. Copy the image and paste it instead." });
});

export const openWithDialog = () => oneAtATime(async () => {
  const path = await open({ multiple: false, directory: false });
  if (path) await openFirst([path]);
});

export const pasteImage = () => oneAtATime(async () => {
  const found = await invoke<ClipboardContents>("clipboard_contents");
  switch (found.kind) {
    case "files":
      return openFirst(found.paths);
    case "image":
      return replaceImage(() => invoke<OpenedImage>("open_clipboard_image"));
    case "text":
      return useEditor.getState().setNotice({ kind: "note", text: "Clipboard holds text, not an image" });
    case "nothing":
      return useEditor.getState().setNotice({ kind: "note", text: "Clipboard has no image" });
  }
});

const isTextBox = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || target.matches("input:not([type=range]), textarea"));

/** Listens for drops and Cmd+V for as long as the app runs. Cmd+O comes from the menu (commands.ts). */
export function useImport() {
  useEffect(() => {
    // Cmd+V and Edit › Paste both arrive as a paste event. In a text box it stays a normal text paste.
    const onPaste = (e: ClipboardEvent) => {
      if (isTextBox(e.target)) return;
      e.preventDefault();
      void pasteImage();
    };
    // WebKit enables Edit › Paste outside a text box only when the page claims it here.
    const onBeforePaste = (e: Event) => {
      if (!isTextBox(e.target)) e.preventDefault();
    };
    document.addEventListener("paste", onPaste);
    document.addEventListener("beforepaste", onBeforePaste);
    const unlisten = getCurrentWebview().onDragDropEvent(({ payload }) => {
      if (payload.type === "drop") void dropFiles(payload.paths);
    });
    return () => {
      document.removeEventListener("paste", onPaste);
      document.removeEventListener("beforepaste", onBeforePaste);
      void unlisten.then((stop) => stop());
    };
  }, []);
}

// Development only: reload instead of swapping in place, for the reason given at the end of store.ts.
if (import.meta.hot) {
  import.meta.hot.accept(() => window.location.reload());
}
