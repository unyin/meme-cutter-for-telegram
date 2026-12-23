import { beforeEach, expect, mock, test } from "bun:test";
import type { ClipboardContents } from "@/bindings/ClipboardContents";
import type { OpenedImage } from "@/bindings/OpenedImage";
import { recipe } from "./recipe.fixture";

let calls: string[] = [];
let picked: string | null = null;
let discard = false;
let clipboard: ClipboardContents = { kind: "nothing" };
let notes: string[] = [];
/** A load waits on this, so a test can look at the editor while it is pending. */
let gate: Promise<void> | undefined;

function opened(fileName: string): OpenedImage {
  return { id: 1, fileName, width: 9, height: 9, trimBoxes: Array(3).fill({ x: 0, y: 0, width: 9, height: 9 }), suggestions: { sticker: { ...recipe }, packIcon: { ...recipe, output: "packIcon" } }, notes };
}

mock.module("@tauri-apps/api/core", () => ({
  invoke: async (command: string, args?: { path: string }) => {
    calls.push(command);
    if (command === "clipboard_contents") return clipboard;
    if (command === "open_clipboard_image") return opened("Pasted image");
    await gate;
    if (args?.path === "broken.png") throw "Can't open broken.png";
    return opened(args!.path);
  },
}));
mock.module("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));
mock.module("@tauri-apps/api/webview", () => ({ getCurrentWebview: () => ({}) }));
mock.module("@tauri-apps/plugin-dialog", () => ({
  open: async () => picked,
  confirm: async () => {
    calls.push("confirm");
    return discard;
  },
}));

const { dropFiles, openWithDialog, pasteImage } = await import("./import");
const { useEditor } = await import("./store");

const fileName = () => useEditor.getState().image?.fileName;
const notice = () => useEditor.getState().notice;

beforeEach(() => {
  useEditor.setState({ image: null, recipe: null, phase: "suggestion", notice: null, draft: null, loading: false });
  [calls, picked, discard, clipboard, notes, gate] = [[], null, false, { kind: "nothing" }, [], undefined];
});

test("several files dropped: the first opens, and the notes share the one line", async () => {
  notes = ["a.png is really a WebP file. Opened anyway."];
  await dropFiles(["a.png", "b.png", "c.png"]);
  expect(fileName()).toBe("a.png");
  expect(notice()).toEqual({ kind: "note", text: "Opened 1 of 3 · a.png is really a WebP file. Opened anyway." });
});

test("a drag without a file says so and keeps the open image", async () => {
  await dropFiles(["a.png"]);
  await dropFiles([]);
  expect(fileName()).toBe("a.png");
  expect(notice()?.text).toBe("That drag has no file in it. Copy the image and paste it instead.");
});

test("a failed import keeps the open image and its edits", async () => {
  await dropFiles(["a.png"]);
  const before = useEditor.getState();
  await dropFiles(["broken.png"]);
  expect(useEditor.getState().image).toBe(before.image);
  expect(useEditor.getState().recipe).toBe(before.recipe);
  expect(notice()).toEqual({ kind: "error", text: "Can't open broken.png" });
});

test("the editor is loading only while a load is pending, whether it succeeds or fails", async () => {
  for (const path of ["a.png", "broken.png"]) {
    let release!: () => void;
    gate = new Promise((resolve) => (release = resolve));
    const done = dropFiles([path]);
    expect(useEditor.getState().loading).toBe(true);
    release();
    await done;
    expect(useEditor.getState().loading).toBe(false);
  }
  expect(notice()?.kind).toBe("error");
});

test("'Discard changes?' is asked only when there are edits, and Cancel keeps them", async () => {
  await dropFiles(["a.png"]);
  await dropFiles(["b.png"]);
  expect(calls).not.toContain("confirm");
  useEditor.getState().commit((r) => ({ ...r, frame: 2 }));
  await dropFiles(["c.png"]);
  expect(calls).toContain("confirm");
  expect(fileName()).toBe("b.png");
  expect(useEditor.getState().recipe?.frame).toBe(2);
  discard = true;
  await dropFiles(["c.png"]);
  expect(fileName()).toBe("c.png");
});

test("'Discard changes?' is not asked about saved edits, until something changes after the save", async () => {
  await dropFiles(["a.png"]);
  const { commit, markSaved, undo } = useEditor.getState();
  commit((r) => ({ ...r, frame: 1 }));
  markSaved(useEditor.getState().recipe!);
  commit((r) => ({ ...r, frame: 2 }));
  await dropFiles(["b.png"]);
  expect(calls).toContain("confirm");
  expect(fileName()).toBe("a.png");

  // Undone back to what was saved: nothing would be lost.
  calls = [];
  undo();
  await dropFiles(["b.png"]);
  expect(calls).not.toContain("confirm");
  expect(fileName()).toBe("b.png");

  // The same edits on the next image have not been saved.
  useEditor.getState().commit((r) => ({ ...r, frame: 1 }));
  await dropFiles(["c.png"]);
  expect(calls).toContain("confirm");
});

test("Open… opens the picked file, and cancelling it does nothing", async () => {
  await openWithDialog();
  expect(calls).toEqual([]);
  picked = "a.png";
  await openWithDialog();
  expect(fileName()).toBe("a.png");
});

test("paste: files, then image data, then the two notices, which never ask about edits", async () => {
  clipboard = { kind: "files", paths: ["a.png", "b.png"] };
  await pasteImage();
  expect(fileName()).toBe("a.png");
  expect(notice()?.text).toBe("Opened 1 of 2");
  clipboard = { kind: "image" };
  await pasteImage();
  expect(fileName()).toBe("Pasted image");
  useEditor.getState().commit((r) => ({ ...r, frame: 1 }));
  clipboard = { kind: "text" };
  await pasteImage();
  expect(notice()?.text).toBe("Clipboard holds text, not an image");
  clipboard = { kind: "nothing" };
  await pasteImage();
  expect(notice()?.text).toBe("Clipboard has no image");
  expect(calls).not.toContain("confirm");
});

test("nothing is opened behind the Save dialog", async () => {
  await dropFiles(["a.png"]);
  useEditor.getState().openSave();
  await dropFiles(["b.png"]);
  await pasteImage();
  expect(fileName()).toBe("a.png");
  useEditor.getState().closeSave();
});
