// Changes that have to wait for a tool, with Rust's answers made up.
import { beforeEach, expect, mock, spyOn, test } from "bun:test";
import type { OpenedImage } from "@/bindings/OpenedImage";
import type { PixelRect } from "@/bindings/PixelRect";
import type { Recipe } from "@/bindings/Recipe";
import type { ToolAtWork } from "@/bindings/ToolAtWork";
import type { ToolsAnswer } from "@/bindings/ToolsAnswer";
import { recipe } from "./recipe.fixture";

let runs: Recipe[] = [];
/** The channel the last run tells its tools through. */
let atWork: { onmessage: (tool: ToolAtWork) => void };
let answer: (r: Recipe) => ToolsAnswer | Promise<ToolsAnswer> = () => found;
/** The model download ends when this does. */
let download = Promise.resolve();
const box = { x: 5, y: 5, width: 20, height: 10 };
const done = (trimBox: PixelRect, subjectFound = true): ToolsAnswer => ({ kind: "done", trimBox, subjectFound });
const found = done(box);
/** As Rust answers when there is no subject: all of the image is kept. */
const noSubject = done({ x: 0, y: 0, width: 300, height: 300 }, false);

mock.module("@tauri-apps/api/core", () => ({
  Channel: class {},
  invoke: async (command: string, args: { recipe: Recipe; progress: { onmessage: (share: number) => void }; atWork: typeof atWork }) => {
    if (command === "tools") return { removeBackground: null, enhance: null, needsDownload: false };
    if (command === "download_enhance_model") {
      args.progress.onmessage(0.42);
      return download;
    }
    runs.push(args.recipe);
    atWork = args.atWork;
    return answer(args.recipe);
  },
}));

const { downloadModel } = await import("./availability");
const { noticeLine, SPINNER_AFTER_MS, spinners, useEditor, withoutSubject } = await import("./store");
const { contentRect, withFrame, withRemoveBackground } = await import("./geometry");

const sticker: Recipe = { ...recipe, trim: true };
const image: OpenedImage = {
  id: 1, fileName: "a.png", width: 300, height: 300, trimBoxes: Array(3).fill({ x: 0, y: 0, width: 300, height: 300 }),
  suggestions: { sticker, packIcon: { ...sticker, output: "packIcon" } }, notes: [], enhanceFailed: false,
};
const still: OpenedImage = { ...image, trimBoxes: image.trimBoxes.slice(0, 1) };
const now = () => useEditor.getState();
const steps = () => useEditor.temporal.getState().pastStates.length;
const cutOut = (on: boolean) => (r: Recipe) => withRemoveBackground(now().image!, r, on ? { keepText: true, edge: 0 } : null);
const enhance = (r: Recipe): Recipe => ({ ...r, enhance: { ...r.enhance, on: true } });
const crop = (r: Recipe): Recipe => ({ ...r, crop: { x: 0, y: 0, width: 200, height: 200 } });
const showing = (frame: number) => (r: Recipe) => withFrame(now().image!, r, frame);
const fails = () => {
  throw "Remove background failed";
};
const enhanceFails = (): ToolsAnswer => ({ kind: "enhanceFailed" });
const line = () => noticeLine(now());
/** All there is to read: the notice strip's line, and whether the Tools section says 'No subject found'. */
const said = () => ({ ...line(), subjectless: withoutSubject(now()) });
const NOTHING: ReturnType<typeof said> = { text: "", kind: "note", dismissable: false, subjectless: false };
const UNCUT = { ...NOTHING, subjectless: true };

/** A tool that is still running until `end` is called. */
function slow(result: ToolsAnswer = found) {
  let end!: () => void;
  const gate = new Promise<void>((resolve) => (end = resolve));
  answer = () => gate.then(() => result);
  return end;
}

beforeEach(() => {
  now().openImage(image);
  now().setNotice(null);
  [runs, answer, download] = [[], () => found, Promise.resolve()];
});

test("nothing changes until the tool is done, then all of it does, in one undo step", async () => {
  const end = now().commit(cutOut(true));
  expect(now().run).not.toBeNull();
  expect(now().recipe).toBe(sticker);
  await end;
  expect(now().run).toBeNull();
  expect(steps()).toBe(1);
  expect(contentRect(now().image!, now().recipe!)).toEqual(box);
  expect(now().recipe!.placement).toMatchObject({ x: 5, y: 5 });
});

test("a result that is known is not asked for again: moving, undo and redo stay immediate", async () => {
  await now().commit(cutOut(true));
  expect(now().commit((r) => ({ ...r, placement: { ...r.placement, x: 9 } }))).toBeUndefined();
  now().undo();
  now().undo();
  expect(now().commit(cutOut(true))).toBeUndefined();
  expect(runs).toHaveLength(1);
});

test("no change starts while a tool runs: a late slider is refused and goes back", async () => {
  await now().commit((r) => ({ ...r, placement: { ...r.placement, x: 1 } }));
  const end = slow();
  const running = now().commit(cutOut(true));
  const before = () => [now().recipe, now().draft, now().phase, now().lock, now().cropBox, steps()];
  const then = before();
  const ed = now();
  // The late slider waits for nothing, so it shows the committed value again at once.
  expect(ed.commit(showing(2))).toBeUndefined();
  ed.preview(showing(1));
  ed.commitDraft();
  ed.nudge(3, 0);
  ed.undo();
  ed.redo();
  ed.adjust();
  ed.manual();
  ed.revertToSuggestion();
  ed.setOutput("packIcon");
  ed.lockSide("height");
  ed.openCrop();
  ed.applyCrop();
  ed.openSave();
  expect(before()).toEqual(then);
  expect(now().saveOpen).toBe(false);
  end();
  await running;
  expect(now().recipe!.removeBackground).not.toBeNull();
  expect(steps()).toBe(2);
});

test("no subject in a still image: a note, and turning Remove background on changes nothing, also the second time", async () => {
  now().openImage(still);
  answer = () => noSubject;
  for (let i = 0; i < 2; i++) {
    await now().commit(cutOut(true));
    expect(said()).toEqual(UNCUT);
    expect([now().recipe, steps(), now().run]).toEqual([sticker, 0, null]);
  }
  expect(runs).toHaveLength(1);
});

test("in an animation Remove background goes on at a frame without a subject, and the next frame with one is cut", async () => {
  answer = (r) => (r.frame === 1 ? noSubject : found);
  await now().commit(showing(1));
  await now().commit(cutOut(true));
  expect(said()).toEqual(UNCUT);
  expect([now().recipe!.removeBackground, steps()]).toEqual([{ keepText: true, edge: 0 }, 2]);
  await now().commit(showing(2));
  expect(said()).toEqual(NOTHING);
  expect(contentRect(now().image!, now().recipe!)).toEqual(box);
});

test("Keep text cuts out again at once while Remove background is on, in one undo step, and follows Undo", async () => {
  await now().setCutOut({ keepText: false });
  expect([runs.length, steps()]).toEqual([0, 0]);
  await now().setCutOut({ keepText: true });
  await now().commit(cutOut(true));
  await now().setCutOut({ keepText: false });
  expect(runs.map((r) => r.removeBackground!.keepText)).toEqual([true, false]);
  expect([now().recipe!.removeBackground!.keepText, now().cutOut.keepText, steps()]).toEqual([false, false, 2]);
  now().undo();
  expect([now().recipe!.removeBackground!.keepText, now().cutOut.keepText]).toEqual([true, true]);
  now().redo();
  expect(now().cutOut.keepText).toBe(false);
});

test("the notice of a save offers to show the file, and no other notice does", () => {
  now().setNotice({ kind: "note", text: "Saved a.webp (9 KB)", saved: true });
  expect(line()).toEqual({ text: "Saved a.webp (9 KB)", kind: "note", dismissable: true, saved: true });
  now().setNotice({ kind: "note", text: "Opened 1 of 2" });
  expect(line().saved).toBeUndefined();
});

test("a change that leaves no subject keeps Remove background on, and the next frame with one is cut again", async () => {
  await now().commit(cutOut(true));
  answer = (r) => (r.frame === 1 ? noSubject : found);
  await now().commit(showing(1));
  expect(said()).toEqual(UNCUT);
  expect(now().recipe).toMatchObject({ frame: 1, removeBackground: { keepText: true } });
  // Uncut: all of the frame, with the pixels that were visible where they were.
  expect(contentRect(now().image!, now().recipe!)).toEqual({ x: 0, y: 0, width: 300, height: 300 });
  expect(now().recipe!.placement).toMatchObject({ x: 0, y: 0 });
  await now().commit(showing(2));
  expect(said()).toEqual(NOTHING);
  expect(contentRect(now().image!, now().recipe!)).toEqual(box);
});

// ---- The notice strip's line (spec 7) ----

/** Frame 2 of 3 has no subject. */
const oneUncut = () => (answer = (r) => (r.frame === 1 ? noSubject : found));
const uncutFrame = async () => {
  oneUncut();
  await now().commit(cutOut(true));
  await now().commit(showing(1));
};
const refused = async () => {
  now().openImage(still);
  answer = () => noSubject;
  await now().commit(cutOut(true));
};
const failed = async () => {
  answer = fails;
  await now().commit(cutOut(true));
};
/** A crop on which Remove background, which was on, fails: the change is kept without it. */
const failedAndKept = async () => {
  await now().commit(cutOut(true));
  answer = fails;
  await now().commit(crop);
};
/** Enhance and Remove background are on, and on frame 2 Enhance fails and there is no subject. */
const bothOnFrame2 = async () => {
  await now().commit(enhance);
  await now().commit(cutOut(true));
  answer = (r) => (r.frame !== 1 ? found : r.enhance.on ? enhanceFails() : noSubject);
  await now().commit(showing(1));
};
const drag = () => {
  now().preview((r) => ({ ...r, placement: { ...r.placement, x: 3 } }));
  now().commitDraft();
};

const error = (text: string, subjectless = false): ReturnType<typeof said> => ({ text, kind: "error", dismissable: false, subjectless });

const LINES: [string, () => unknown, ReturnType<typeof said>][] = [
  ["a failure", failed, error("Remove background failed")],
  ["a failure, then the retry that works", async () => (await failed(), (answer = () => found), await now().commit(cutOut(true))), NOTHING],
  [
    "a failed Enhance, then the retry that works",
    async () => {
      answer = enhanceFails;
      await now().commit(enhance);
      expect(said()).toEqual(error("Enhance failed"));
      answer = () => found;
      await now().commit(enhance);
    },
    NOTHING,
  ],
  ["a failure whose change is kept", failedAndKept, error("Remove background failed")],
  ["Undo after it", async () => (await failedAndKept(), now().undo()), NOTHING],
  ["Undo and Redo back to it", async () => (await failedAndKept(), now().undo(), now().redo()), NOTHING],
  ["a refused turn-on", refused, UNCUT],
  ["a drag after a refused turn-on", async () => (await refused(), drag()), NOTHING],
  ["a nudge after a refused turn-on", async () => (await refused(), now().nudge(1, 0)), NOTHING],
  ["Manual after a refused turn-on", async () => (await refused(), now().manual()), NOTHING],
  ["Adjust after a refused turn-on", async () => (await refused(), now().adjust()), NOTHING],
  ["Revert after a refused turn-on", async () => (await refused(), now().revertToSuggestion()), NOTHING],
  ["another image after a refused turn-on", async () => (await refused(), now().openImage(image)), NOTHING],
  ["an uncut frame", uncutFrame, UNCUT],
  ["moving it about", async () => (await uncutFrame(), drag(), now().nudge(1, 0)), UNCUT],
  ["Undo to the cut frame", async () => (await uncutFrame(), now().undo()), NOTHING],
  ["Redo onto the uncut frame", async () => (await uncutFrame(), now().undo(), now().redo()), UNCUT],
  ["Manual after an uncut frame", async () => (await uncutFrame(), now().manual()), NOTHING],
  ["Adjust after an uncut frame", async () => (await uncutFrame(), now().adjust()), NOTHING],
  ["Revert after an uncut frame", async () => (await uncutFrame(), now().revertToSuggestion()), NOTHING],
  ["a failed Enhance on a frame without a subject", bothOnFrame2, error("Enhance failed", true)],
  ["the next frame, with a subject, after that", async () => (await bothOnFrame2(), await now().commit(showing(2))), NOTHING],
  [
    "a refused turn-on whose Enhance failed too",
    async () => {
      now().openImage(still);
      await now().commit(enhance);
      answer = (r) => (r.enhance.on ? enhanceFails() : noSubject);
      await now().commit(cutOut(true));
      expect(now().recipe).toMatchObject({ removeBackground: null, enhance: { on: true } });
    },
    error("Enhance failed", true),
  ],
  [
    "a notice, a tool's failure and work going on share the line, red for the failure",
    async () => {
      await failed();
      now().setNotice({ kind: "note", text: "Opened 1 of 2" });
      now().setProgress({ download: "Downloading" });
    },
    { text: "Opened 1 of 2 · Remove background failed · Downloading", kind: "error", dismissable: true, subjectless: false },
  ],
  [
    "Dismiss leaves the error and the work",
    async () => {
      await failed();
      now().setNotice({ kind: "note", text: "Opened 1 of 2" });
      now().setProgress({ download: "Downloading" });
      now().dismissNotes();
    },
    error("Remove background failed · Downloading"),
  ],
];

for (const [name, steps, expected] of LINES) {
  test(`what is said: ${name}`, async () => {
    now().setProgress({ download: undefined });
    await steps();
    expect(said()).toEqual(expected);
    now().setProgress({ download: undefined });
  });
}

test("a tool that fails: an error, and Remove background that was on goes off with the change kept", async () => {
  answer = fails;
  await now().commit(cutOut(true));
  expect(now().toolNotice).toEqual({ kind: "error", text: "Remove background failed" });
  expect([now().recipe, steps()]).toEqual([sticker, 0]);
  answer = () => found;
  await now().commit(cutOut(true));
  answer = fails;
  await now().commit(crop);
  expect(now().recipe).toMatchObject({ removeBackground: null, crop: { width: 200 } });
  expect(steps()).toBe(2);
});

test("Enhance that fails says so and leaves the image as it was; one that was on goes off with the crop kept", async () => {
  await now().commit(enhance);
  expect(now().recipe!.enhance.on).toBe(true);
  answer = enhanceFails;
  await now().commit(crop);
  expect(line()).toEqual({ text: "Enhance failed", kind: "error", dismissable: false });
  expect(now().recipe).toMatchObject({ enhance: { on: false }, crop: { width: 200 }, placement: { scalePercent: 100, x: 156, y: 156 } });
  const before = now().recipe;
  await now().commit(enhance);
  expect(now().recipe).toBe(before);
});

test("the crop box stays up until the tool has run", async () => {
  await now().commit(enhance);
  now().openCrop();
  now().setCropBox({ x: 0, y: 0, width: 200, height: 200 });
  now().applyCrop();
  expect(now().cropBox).not.toBeNull();
  await new Promise((r) => setTimeout(r));
  expect([now().cropBox, now().appliedBox]).toEqual([null, { x: 0, y: 0, width: 200, height: 200 }]);
});

test("'Preparing text recognition' waits until a run is slower than any warm one, and goes with the run", async () => {
  const timer = spyOn(globalThis, "setTimeout");
  const end = slow();
  const running = now().commit(cutOut(true));
  const [show, wait, text] = timer.mock.calls[timer.mock.calls.length - 1] as unknown as [(text: string) => void, number, string];
  timer.mockRestore();
  expect(wait).toBeGreaterThan(1800);
  expect(wait).toBe(3000);
  now().setNotice({ kind: "note", text: "Opened 1 of 2" });
  show(text);
  expect(now().progress.preparing).toBe("Preparing text recognition (first time only)");
  expect(now().notice?.text).toBe("Opened 1 of 2");
  end();
  await running;
  expect(now().progress.preparing).toBeUndefined();
});

test("the model download shows beside the other notices, and a new image doesn't take it away", async () => {
  let end!: () => void;
  download = new Promise<void>((resolve) => (end = resolve));
  now().setNotice({ kind: "note", text: "Opened 1 of 2" });
  const downloading = downloadModel();
  expect(now().progress.download).toBe("Downloading the Enhance model: 42%");
  expect(now().notice?.text).toBe("Opened 1 of 2");
  now().openImage(image);
  now().setNotice(null);
  expect(now().progress.download).toBe("Downloading the Enhance model: 42%");
  end();
  await downloading;
  expect(now().progress.download).toBeUndefined();
  expect(now().notice).toEqual({ kind: "note", text: "Enhance is ready. You can turn it on now." });
});

test("a failed model download is no longer shown once it is tried again, and an import's note stays", async () => {
  download = Promise.reject("offline");
  await downloadModel();
  expect(now().notice).toEqual({ kind: "error", text: "The Enhance model could not be downloaded: offline" });
  download = Promise.resolve();
  const again = downloadModel();
  expect(noticeLine(now())).toMatchObject({ kind: "note", text: "Downloading the Enhance model: 42%" });
  await again;
  download = Promise.reject("offline");
  await downloadModel();
  now().setNotice({ kind: "note", text: "Opened 1 of 2" });
  download = Promise.resolve();
  const third = downloadModel();
  expect(now().notice?.text).toBe("Opened 1 of 2");
  await third;
});

test("the Keep text checkbox goes back when its run is abandoned and the picture stays", async () => {
  await now().commit(cutOut(true));
  const end = slow();
  const run = now().setCutOut({ keepText: false });
  expect(now().cutOut.keepText).toBe(false);
  now().abandonRun();
  expect(now().cutOut.keepText).toBe(true);
  end();
  await run;
  expect([now().recipe!.removeBackground!.keepText, now().cutOut.keepText, steps()]).toEqual([true, true, 1]);
});

test("Edge shows at once, is remembered while Remove background is off, and starts at 0 for a new image", async () => {
  await now().commit(cutOut(true));
  const run = now().setCutOut({ edge: 2 });
  expect([now().cutOut.edge, now().recipe!.removeBackground!.edge]).toEqual([2, 0]);
  await run;
  expect(now().recipe!.removeBackground).toEqual({ keepText: true, edge: 2 });
  await now().commit((r) => withRemoveBackground(now().image!, r, null));
  expect([now().recipe!.removeBackground, now().cutOut.edge]).toEqual([null, 2]);
  await now().commit((r) => withRemoveBackground(now().image!, r, now().cutOut));
  expect(now().recipe!.removeBackground!.edge).toBe(2);
  now().openImage(now().image!);
  expect(now().cutOut).toEqual({ keepText: true, edge: 0 });
});

/** Starts `act` and gives what its wait of `SPINNER_AFTER_MS` does when it is over. */
function withSpinnerWait<T>(act: () => T): [T, () => void] {
  const timer = spyOn(globalThis, "setTimeout");
  const result = act();
  const call = timer.mock.calls.find(([, wait]) => wait === SPINNER_AFTER_MS);
  timer.mockRestore();
  if (!call) throw new Error("no spinner wait was started");
  return [result, call[0] as () => void];
}

const spinning = () => spinners(now());
const NO_SPINNER = { strip: false, title: null, canvas: false };

test("a tool run shows no spinner for its first second, then one beside the tool at work, and none once it ends", async () => {
  now().adjust();
  const end = slow();
  const [running, longer] = withSpinnerWait(() => now().commit((r) => cutOut(true)(enhance(r))));
  atWork.onmessage("enhance");
  expect(spinning()).toEqual(NO_SPINNER);
  longer();
  expect(spinning()).toEqual({ ...NO_SPINNER, title: "enhance" });
  atWork.onmessage("removeBackground");
  expect(spinning()).toEqual({ ...NO_SPINNER, title: "removeBackground" });
  // The inspector is open, so the strip says nothing, and has no spinner without words to stand by.
  expect(line().text).toBe("");
  end();
  await running;
  expect([now().longWait, now().atWork, spinning()]).toEqual([false, null, NO_SPINNER]);
});

test("the strip's spinner stands beside any text there during a wait", async () => {
  now().adjust();
  const end = slow();
  const [running, longer] = withSpinnerWait(() => now().commit(cutOut(true)));
  longer();
  expect(spinning().strip).toBe(false);
  now().setNotice({ kind: "note", text: "Opened 1 of 2" });
  expect(spinning().strip).toBe(true);
  end();
  await running;
  expect(spinning().strip).toBe(false);
});

test("a slow run while the Suggestion shows says 'Building Suggestion', with the spinner beside it", async () => {
  expect(now().phase).toBe("suggestion");
  const end = slow();
  // The change is made in the inspector's absence: the phase stays until the run is done.
  const [running, longer] = withSpinnerWait(() => now().commit(cutOut(true)));
  expect(line().text).toBe("");
  longer();
  expect([now().phase, line().text, spinning()]).toEqual(["suggestion", "Building Suggestion", { ...NO_SPINNER, strip: true }]);
  end();
  await running;
  expect([now().phase, line().text, spinning()]).toEqual(["editing", "", NO_SPINNER]);
});

test("the model download always has the strip's spinner", async () => {
  let end!: () => void;
  download = new Promise<void>((resolve) => (end = resolve));
  const downloading = downloadModel();
  expect([now().longWait, spinning()]).toEqual([false, { ...NO_SPINNER, strip: true }]);
  end();
  await downloading;
  expect(spinning().strip).toBe(false);
});

test("an image load has the spinner over the Canvas after a second, and only a load has it", () => {
  const [, longer] = withSpinnerWait(() => now().setLoading(true));
  expect(spinning().canvas).toBe(false);
  longer();
  expect(spinning()).toEqual({ ...NO_SPINNER, canvas: true });
  now().setLoading(false);
  expect([now().longWait, spinning()]).toEqual([false, NO_SPINNER]);
});

test("an Enhance that fails and is run again without it is one wait: the spinner stays", async () => {
  now().adjust();
  await now().commit((r) => cutOut(true)(enhance(r)));
  let fail!: () => void;
  const end = slow();
  const again = answer;
  answer = () => new Promise<ToolsAnswer>((resolve) => (fail = () => resolve(enhanceFails()))).finally(() => (answer = again));
  const [running, longer] = withSpinnerWait(() => now().commit(crop));
  longer();
  const first = now().run;
  fail();
  await new Promise((r) => setTimeout(r));
  // Remove background runs again for the Recipe without Enhance.
  expect([now().run !== first, now().run !== null, now().longWait]).toEqual([true, true, true]);
  end();
  await running;
  expect([now().longWait, now().recipe!.enhance.on]).toEqual([false, false]);
});
