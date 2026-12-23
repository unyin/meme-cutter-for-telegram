import { beforeEach, expect, mock, spyOn, test } from "bun:test";
import type { ClipboardContents } from "@/bindings/ClipboardContents";
import type { OpenedImage } from "@/bindings/OpenedImage";
import type { Recipe } from "@/bindings/Recipe";
import type { ToolsAnswer } from "@/bindings/ToolsAnswer";
import { recipe } from "./recipe.fixture";

let calls: string[] = [];
let picked: string | null = null;
let discard = false;
let clipboard: ClipboardContents = { kind: "nothing" };
let notes: string[] = [];
let enhanceFailed = false;
/** One per tool run, in order: it ends when the test says how. */
let toolRuns: { end: (answer: ToolsAnswer) => void; fail: (error: string) => void }[] = [];
/** The next clipboard read waits on this. */
let reading: Promise<void> | undefined;
/** Set to answer 'Discard changes?' later: the dialog is up until it is called. */
let answerLater: ((discard: boolean) => void) | null | undefined;
let nextId = 1;
/** A load waits on this, so a test can look at the editor while it is pending. */
let gate: Promise<void> | undefined;

function opened(fileName: string): OpenedImage {
  return { id: nextId++, fileName, width: 9, height: 9, trimBoxes: Array(3).fill({ x: 0, y: 0, width: 9, height: 9 }), suggestions: { sticker: { ...recipe }, packIcon: { ...recipe, output: "packIcon" } }, notes, enhanceFailed };
}

mock.module("@tauri-apps/api/core", () => ({
  Channel: class {},
  invoke: async (command: string, args?: { path: string }) => {
    calls.push(command);
    if (command === "run_tools") return new Promise<ToolsAnswer>((end, fail) => toolRuns.push({ end, fail }));
    if (command === "clipboard_contents") {
      await reading;
      return clipboard;
    }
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
    if (answerLater === null) return new Promise<boolean>((resolve) => (answerLater = resolve));
    return discard;
  },
}));

const { dropFiles, openWithDialog, pasteImage } = await import("./import");
const { onMenu } = await import("./commands");
const { isBusy, noticeLine, useEditor } = await import("./store");

const fileName = () => useEditor.getState().image?.fileName;
const notice = () => useEditor.getState().notice;

beforeEach(() => {
  useEditor.setState({ image: null, recipe: null, phase: "suggestion", notice: null, toolNotice: null, progress: {}, draft: null, loading: false, run: null });
  [calls, picked, discard, clipboard, notes, gate] = [[], null, false, { kind: "nothing" }, [], undefined];
  [enhanceFailed, toolRuns, reading, answerLater] = [false, [], undefined, undefined];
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

test("an Enhance that failed during the import is an error, on one line with the notes", async () => {
  [enhanceFailed, notes] = [true, ["a.png is really a WebP file. Opened anyway."]];
  await dropFiles(["a.png"]);
  expect(noticeLine(useEditor.getState())).toEqual({ text: "a.png is really a WebP file. Opened anyway. · Enhance failed", kind: "error", dismissable: true });
});

// ---- Imports while a tool runs (spec 4.1) ----

const now = () => useEditor.getState();
const steps = () => useEditor.temporal.getState().pastStates.length;
const tick = () => new Promise((resolve) => setTimeout(resolve));
const cutOut = (r: Recipe): Recipe => ({ ...r, removeBackground: { keepText: true, edge: 0 } });
const found: ToolsAnswer = { kind: "done", trimBox: { x: 1, y: 1, width: 5, height: 5 }, subjectFound: true };

/** An open image with a tool running on it. The run's own promise is wrapped, so as not to be waited for here. */
async function running(change: (r: Recipe) => Recipe = cutOut) {
  await dropFiles(["a.png"]);
  const done = now().commit(change);
  expect(now().run).not.toBeNull();
  return { done };
}

test("an import while a tool runs asks at once; Cancel lets the tool finish, before or after the answer", async () => {
  for (const finishFirst of [true, false]) {
    // Discard the last round's image without being asked for an answer.
    useEditor.setState({ run: null });
    [toolRuns, discard, answerLater] = [[], true, undefined];
    const { done } = await running();
    answerLater = null;
    calls = [];
    const importing = dropFiles(["b.png"]);
    await tick();
    expect(calls).toEqual(["confirm"]);
    if (finishFirst) toolRuns[0].end(found);
    await tick();
    answerLater!(false);
    await importing;
    if (!finishFirst) toolRuns[0].end(found);
    await done;
    expect(fileName()).toBe("a.png");
    expect(now().recipe!.removeBackground).not.toBeNull();
    expect([steps(), isBusy(now())]).toEqual([1, false]);
  }
});

const ENDINGS: [string, (run: (typeof toolRuns)[number]) => void][] = [
  ["success", (run) => run.end(found)],
  ["no subject", (run) => run.end({ ...found, subjectFound: false })],
  ["a failed Enhance", (run) => run.end({ kind: "enhanceFailed" })],
  ["an error", (run) => run.fail("Remove background failed")],
];

for (const [outcome, finish] of ENDINGS) {
  test(`a discarded tool run that ends in ${outcome} leaves no trace, during the import and after it`, async () => {
    // Enhance is on too, so that a failure would have something to retry.
    const { done } = await running((r) => cutOut({ ...r, enhance: { on: true, factor: "suggested" } }));
    const old = now().image!;
    discard = true;
    let load!: () => void;
    gate = new Promise((resolve) => (load = resolve));
    notes = ["new"];
    const importing = dropFiles(["b.png"]);
    await tick();
    // Discarded before the new image is in.
    expect([now().run, now().loading]).toEqual([null, true]);
    const before = () => [now().image, now().recipe, now().notice, now().toolNotice, now().progress, now().loading, steps(), old.cuts.size];
    const then = before();
    finish(toolRuns[0]);
    await done;
    expect(before()).toEqual(then);
    load();
    await importing;
    expect(fileName()).toBe("b.png");
    expect(notice()).toEqual({ kind: "note", text: "new" });
    expect([now().recipe, steps(), isBusy(now()), toolRuns.length]).toEqual([now().image!.suggestions.sticker, 0, false, 1]);
  });

  test(`a discarded tool run that ends in ${outcome} doesn't disturb the new image's own run`, async () => {
    const { done } = await running();
    discard = true;
    await dropFiles(["b.png"]);
    const next = now().commit(cutOut);
    const run = now().run;
    finish(toolRuns[0]);
    await done;
    expect([now().run, now().recipe!.removeBackground, noticeLine(now()).text, steps(), now().image!.cuts.size]).toEqual([run, null, "", 0, 1]);
    toolRuns[1].end(found);
    await next;
    expect(now().recipe!.removeBackground).not.toBeNull();
    expect([steps(), isBusy(now()), now().image!.cuts.size]).toEqual([1, false, 2]);
  });
}

test("the slow text of a discarded run never shows", async () => {
  const timer = spyOn(globalThis, "setTimeout");
  await running();
  const [show] = timer.mock.calls.find(([, wait]) => wait === 3000) as unknown as [(text: string) => void];
  timer.mockRestore();
  discard = true;
  await dropFiles(["b.png"]);
  show("Preparing text recognition (first time only)");
  expect(now().progress.preparing).toBeUndefined();
});

test("a tool started while the clipboard was read is seen, whether it is still running or done", async () => {
  for (const finishFirst of [true, false]) {
    useEditor.setState({ run: null });
    [toolRuns, discard] = [[], true];
    await dropFiles(["a.png"]);
    discard = false;
    let read!: () => void;
    reading = new Promise((resolve) => (read = resolve));
    clipboard = { kind: "image" };
    calls = [];
    const pasting = pasteImage();
    const done = now().commit(cutOut);
    if (finishFirst) {
      toolRuns[0].end(found);
      await done;
    }
    read();
    await pasting;
    expect(calls).toContain("confirm");
    expect(fileName()).toBe("a.png");
    if (!finishFirst) toolRuns[0].end(found);
    await done;
    expect(now().recipe!.removeBackground).not.toBeNull();
    reading = undefined;
  }
});

test("Open… from the menu is taken while a tool runs, but not while an image loads", async () => {
  await running();
  [picked, discard] = ["b.png", true];
  onMenu("open");
  await tick();
  expect(fileName()).toBe("b.png");

  let load!: () => void;
  gate = new Promise((resolve) => (load = resolve));
  const importing = dropFiles(["c.png"]);
  await tick();
  calls = [];
  onMenu("open");
  await pasteImage();
  await dropFiles(["d.png"]);
  expect(calls).toEqual([]);
  load();
  await importing;
  expect(fileName()).toBe("c.png");
});
