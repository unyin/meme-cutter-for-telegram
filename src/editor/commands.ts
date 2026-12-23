// Commands from the menu bar and the plain keys (spec 11), and the settings the View menu changes.
import { useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { MenuCommand } from "@/bindings/MenuCommand";
import type { Settings } from "@/bindings/Settings";
import { askForTools } from "./availability";
import { type Turn, turnedImage } from "./geometry";
import { importing, openWithDialog } from "./import";
import { isBusy, useEditor } from "./store";
import { stepZoom, zoomTo } from "./view";

/** Turns or flips the image. Works from the Suggestion too: changing it by hand is Adjust. */
export function turn(how: Turn) {
  const { cropBox, draft, commit } = useEditor.getState();
  if (!cropBox && !draft) void commit((r, image) => turnedImage(image, r, how));
}

/**
 * Opens the Save dialog, but not during an import, which would change the image behind it. A number still being
 * typed is committed first, so that it is in the saved file.
 */
export function save() {
  if (importing()) return;
  const { activeElement } = document;
  if (activeElement instanceof HTMLElement) activeElement.blur();
  useEditor.getState().openSave();
}

/**
 * In a box being typed in, Undo and Redo mean the typing. Such a box is marked `data-typing` (NumberBox, the
 * Save dialog's name); one that only has focus has nothing of its own to undo.
 */
export function undoOrRedo(which: "undo" | "redo") {
  if (document.activeElement?.matches("[data-typing]")) document.execCommand(which);
  else if (!useEditor.getState().saveOpen) useEditor.getState()[which]();
}

export const zoomActual = () => useEditor.getState().userView((v) => zoomTo(v, 1));
export const zoomStep = (direction: "in" | "out") => useEditor.getState().userView((v) => zoomTo(v, stepZoom(v.zoom, direction)));

const COMMANDS: Record<MenuCommand, () => void> = {
  open: () => void openWithDialog(),
  save,
  undo: () => undoOrRedo("undo"),
  redo: () => undoOrRedo("redo"),
  rotateLeft: () => turn("left"),
  rotateRight: () => turn("right"),
  flipHorizontal: () => turn("flipHorizontal"),
  flipVertical: () => turn("flipVertical"),
  zoomFit: () => useEditor.getState().userView("fit"),
  zoomActual,
  zoomIn: () => zoomStep("in"),
  zoomOut: () => zoomStep("out"),
};

/**
 * Behind the Save dialog only Undo and Redo work, and those only for the typing in it. While a tool runs only Open…
 * works, and it asks before it discards the run; while an image loads nothing does (import.ts ignores a second
 * import).
 */
export function onMenu(command: MenuCommand) {
  const state = useEditor.getState();
  if ((command !== "open" && isBusy(state)) || (state.saveOpen && command !== "undo" && command !== "redo")) return;
  COMMANDS[command]();
}

const ARROWS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

/** Arrows nudge; Enter and Esc finish the Crop tool. Controls that use these keys themselves keep them. */
export function onKeyDown(e: KeyboardEvent) {
  const state = useEditor.getState();
  const { cropBox, phase, saveOpen, applyCrop, cancelCrop, nudge } = state;
  if (e.defaultPrevented || isBusy(state) || saveOpen || e.metaKey || e.ctrlKey || e.altKey) return;
  const target = e.target instanceof Element ? e.target : null;
  if (cropBox) {
    const finish = e.key === "Escape" ? cancelCrop : e.key === "Enter" && !target?.closest("button") ? applyCrop : null;
    // Else macOS also acts on the key: a beep, or leaving full screen.
    if (finish) e.preventDefault();
    finish?.();
    return;
  }
  const arrow = ARROWS[e.key];
  if (!arrow || phase !== "editing" || target?.closest("input, textarea, [data-slot=toggle-group]")) return;
  e.preventDefault();
  const px = e.shiftKey ? 10 : 1;
  nudge(arrow[0] * px, arrow[1] * px);
}

export function useCommands() {
  useEffect(() => {
    const { setSettings, setNotice } = useEditor.getState();
    const report = (e: unknown) => setNotice({ kind: "error", text: String(e) });
    invoke<Settings>("settings").then(setSettings, report);
    askForTools().catch(report);
    const unlisten = [
      listen<MenuCommand>("menu", ({ payload }) => onMenu(payload)),
      listen<Settings>("settings", ({ payload }) => setSettings(payload)),
    ];
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      unlisten.forEach((p) => void p.then((stop) => stop()));
    };
  }, []);
}

// Development only: reload instead of swapping in place, for the reason given at the end of store.ts.
if (import.meta.hot) {
  import.meta.hot.accept(() => window.location.reload());
}
