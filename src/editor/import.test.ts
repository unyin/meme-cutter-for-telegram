import { beforeEach, expect, mock, test } from "bun:test";
import type { ClipboardContents } from "@/bindings/ClipboardContents";
import type { OpenedImage } from "@/bindings/OpenedImage";
import type { Recipe } from "@/bindings/Recipe";

let calls: string[] = [];
let picked: string | null = null;
let discard = false;
let clipboard: ClipboardContents = { kind: "nothing" };
let notes: string[] = [];

const recipe: Recipe = {
  output: "sticker",
  frame: 0,
  orientation: { quarterTurns: 0, mirrored: false },
  crop: null,
  enhance: { on: false, factor: "suggested" },
  removeBackground: null,
  trim: true,
  canvas: { width: 512, height: 512 },
  placement: { scalePercent: 100, x: 0, y: 0 },
};

function opened(fileName: string): OpenedImage {
  return { id: 1, fileName, width: 9, height: 9, frameCount: 3, suggestions: { sticker: { ...recipe }, packIcon: { ...recipe, output: "packIcon" } }, notes };
}

mock.module("@tauri-apps/api/core", () => ({
  invoke: async (command: string, args?: { path: string }) => {
    calls.push(command);
    if (command === "clipboard_contents") return clipboard;
    if (command === "open_clipboard_image") return opened("Pasted image");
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
  useEditor.setState({ image: null, recipe: null, phase: "suggestion", notice: null, draftFrame: null });
  [calls, picked, discard, clipboard, notes] = [[], null, false, { kind: "nothing" }, []];
});

test("several files dropped: the first opens, and the notes share the one line", async () => {
  notes = ["a.png is really a WebP file. Opened anyway."];
  await dropFiles(["a.png", "b.png", "c.png"]);
  expect(fileName()).toBe("a.png");
  expect(notice()).toEqual({ kind: "note", text: "Opened 1 of 3 · a.png is really a WebP file. Opened anyway." });
});

test("a failed import keeps the open image and its edits", async () => {
  await dropFiles(["a.png"]);
  const before = useEditor.getState();
  await dropFiles(["broken.png"]);
  expect(useEditor.getState().image).toBe(before.image);
  expect(useEditor.getState().recipe).toBe(before.recipe);
  expect(notice()).toEqual({ kind: "error", text: "Can't open broken.png" });
});

test("'Discard changes?' is asked only when there are edits, and Cancel keeps them", async () => {
  await dropFiles(["a.png"]);
  await dropFiles(["b.png"]);
  expect(calls).not.toContain("confirm");
  useEditor.getState().setFrame(2);
  await dropFiles(["c.png"]);
  expect(calls).toContain("confirm");
  expect(fileName()).toBe("b.png");
  expect(useEditor.getState().recipe?.frame).toBe(2);
  discard = true;
  await dropFiles(["c.png"]);
  expect(fileName()).toBe("c.png");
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
  useEditor.getState().setFrame(1);
  clipboard = { kind: "text" };
  await pasteImage();
  expect(notice()?.text).toBe("Clipboard holds text, not an image");
  clipboard = { kind: "nothing" };
  await pasteImage();
  expect(notice()?.text).toBe("Clipboard has no image");
  expect(calls).not.toContain("confirm");
});
