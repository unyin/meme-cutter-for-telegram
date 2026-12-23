import { beforeEach, expect, test } from "bun:test";
import type { OpenedImage } from "@/bindings/OpenedImage";
import type { Recipe } from "@/bindings/Recipe";
import { recipe as sticker } from "./recipe.fixture";
import { cropOnScreen, hasEdits, useEditor } from "./store";

const packIcon: Recipe = { ...sticker, output: "packIcon", canvas: { width: 100, height: 100 }, placement: { scalePercent: 50, x: 40, y: 40 } };

const image: OpenedImage = {
  id: 1,
  fileName: "test.png",
  width: 40,
  height: 40,
  trimBoxes: Array(6).fill({ x: 0, y: 0, width: 40, height: 40 }),
  suggestions: { sticker, packIcon },
  notes: [],
  enhanceFailed: false,
};

beforeEach(() =>
  useEditor.setState({
    image: null, recipe: null, draft: null, phase: "suggestion", notice: null, cropBox: null, appliedBox: null, cropDrag: false, view: null,
  }),
);

const now = () => useEditor.getState();
const steps = () => useEditor.temporal.getState().pastStates.length;
const showing = (frame: number) => (r: Recipe) => ({ ...r, frame });

test("each commit is one undo step; UI state is not history", () => {
  const ed = useEditor.getState();
  ed.openImage(image);
  ed.adjust();
  ed.commit((r) => ({ ...r, output: "packIcon", canvas: { width: 100, height: 100 } }));
  ed.setNotice({ kind: "note", text: "hi" });
  const history = useEditor.temporal.getState();
  expect(history.pastStates.length).toBe(1);
  history.undo();
  expect(useEditor.getState().recipe?.output).toBe("sticker");
  expect(useEditor.getState().phase).toBe("editing");
  useEditor.temporal.getState().redo();
  expect(useEditor.getState().recipe?.canvas).toEqual({ width: 100, height: 100 });
});

test("opening an image clears the history and shows the Suggestion", () => {
  const ed = useEditor.getState();
  ed.openImage(image);
  ed.adjust();
  ed.commit((r) => ({ ...r, trim: true }));
  ed.openImage(image);
  expect(useEditor.temporal.getState().pastStates.length).toBe(0);
  expect(useEditor.getState().phase).toBe("suggestion");
});

test("Revert to Suggestion hides the inspector; undoing it brings the edits and the inspector back", () => {
  const ed = useEditor.getState();
  ed.openImage(image);
  ed.adjust();
  ed.commit((r) => ({ ...r, trim: true }));
  useEditor.getState().revertToSuggestion();
  expect(useEditor.getState().phase).toBe("suggestion");
  expect(useEditor.getState().recipe?.trim).toBe(false);
  useEditor.temporal.getState().undo();
  expect(useEditor.getState().phase).toBe("editing");
  expect(useEditor.getState().recipe?.trim).toBe(true);
  useEditor.temporal.getState().redo();
  expect(useEditor.getState().phase).toBe("suggestion");
});

test("undoing edits made after Adjust keeps the inspector open", () => {
  const ed = useEditor.getState();
  ed.openImage(image);
  ed.adjust();
  ed.commit((r) => ({ ...r, trim: true }));
  useEditor.temporal.getState().undo();
  expect(useEditor.getState().phase).toBe("editing");
  expect(useEditor.getState().recipe?.trim).toBe(false);
});

test("switching the output shows its Suggestion, but keeps the edits once there are any", () => {
  const ed = useEditor.getState();
  ed.openImage(image);
  ed.setOutput("packIcon");
  expect(useEditor.getState().recipe).toBe(packIcon);
  ed.adjust();
  ed.commit(showing(3));
  ed.setOutput("sticker");
  // The content stays the same way off the Canvas's centre.
  const placement = { scalePercent: 50, x: 40 + 206, y: 40 + 206 };
  expect(useEditor.getState().recipe).toEqual({ ...packIcon, frame: 3, output: "sticker", canvas: { width: 512, height: 512 }, placement });
  ed.revertToSuggestion();
  expect(useEditor.getState().recipe).toBe(sticker);
});

test("after Adjust with no edits, switching the output shows its Suggestion and keeps the inspector open", () => {
  const ed = useEditor.getState();
  ed.openImage(image);
  ed.adjust();
  ed.setOutput("packIcon");
  expect(useEditor.getState().recipe).toBe(packIcon);
  ed.setOutput("sticker");
  expect(useEditor.getState().recipe).toBe(sticker);
  expect(hasEdits(useEditor.getState())).toBe(false);
  expect(useEditor.getState().phase).toBe("editing");
});

test("a change that is changed back is not an edit", () => {
  const ed = useEditor.getState();
  ed.openImage(image);
  ed.adjust();
  ed.commit(showing(1));
  ed.commit(showing(0));
  expect(useEditor.getState().recipe).not.toBe(sticker);
  expect(hasEdits(useEditor.getState())).toBe(false);
  ed.setOutput("packIcon");
  expect(useEditor.getState().recipe).toBe(packIcon);
  useEditor.temporal.getState().undo();
  useEditor.temporal.getState().undo();
  expect(useEditor.getState().recipe?.frame).toBe(1);
  expect(hasEdits(useEditor.getState())).toBe(true);
  useEditor.getState().revertToSuggestion();
  expect(useEditor.getState().recipe).toEqual(sticker);
});

test("a new image always opens as a Sticker, even after a Pack Icon", () => {
  const ed = useEditor.getState();
  ed.openImage(image);
  ed.setOutput("packIcon");
  ed.openImage({ ...image, id: 2 });
  expect(useEditor.getState().recipe).toBe(sticker);
});

test("only edits ask before being replaced", () => {
  const ed = useEditor.getState();
  expect(hasEdits(useEditor.getState())).toBe(false);
  ed.openImage(image);
  ed.setOutput("packIcon");
  ed.adjust();
  expect(hasEdits(useEditor.getState())).toBe(false);
  ed.commit(showing(1));
  expect(hasEdits(useEditor.getState())).toBe(true);
  useEditor.temporal.getState().undo();
  expect(hasEdits(useEditor.getState())).toBe(false);
});

test("a drag is one undo step however far it went, and keeps every other edit", () => {
  const ed = now();
  ed.openImage(image);
  ed.commit((r) => ({ ...r, trim: true, placement: { scalePercent: 30, x: 7, y: -3 } }));
  [1, 2, 3, 4].forEach((frame) => ed.preview(showing(frame)));
  expect([steps(), now().recipe?.frame, now().draft?.frame]).toEqual([1, 0, 4]);
  ed.commitDraft();
  expect(now().draft).toBe(null);
  expect(now().recipe).toEqual({ ...sticker, frame: 4, trim: true, placement: { scalePercent: 30, x: 7, y: -3 } });
  expect(steps()).toBe(2);
  // Dragged and brought back: nothing changed, so no step.
  ed.preview(showing(2));
  ed.preview(showing(4));
  ed.commitDraft();
  expect(steps()).toBe(2);
});

test("nudges in quick succession are one undo step; anything else in between ends the burst", async () => {
  const ed = now();
  ed.openImage(image);
  ed.adjust();
  for (let i = 0; i < 5; i++) ed.nudge(1, 0);
  expect([steps(), now().recipe?.placement.x]).toEqual([1, 5]);
  ed.commit(showing(1));
  ed.nudge(0, 10);
  ed.nudge(0, 10);
  expect(steps()).toBe(3);
  ed.undo();
  expect(now().recipe?.placement).toEqual({ scalePercent: 100, x: 5, y: 0 });
  ed.nudge(-1, 0);
  await Bun.sleep(550);
  ed.nudge(-1, 0);
  expect(steps()).toBe(4);
  ed.undo();
  ed.undo();
  ed.undo();
  ed.undo();
  expect(now().recipe).toEqual(sticker);
});

test("the history holds 100 steps", () => {
  const ed = now();
  ed.openImage(image);
  for (let x = 1; x <= 120; x++) ed.commit((r) => ({ ...r, placement: { ...r.placement, x } }));
  expect(steps()).toBe(100);
});

test("Adjust after Manual or edits goes back to the Suggestion with the inspector open, in one undo step", () => {
  const ed = useEditor.getState();
  ed.openImage(image);
  ed.manual();
  const manual = useEditor.getState().recipe;
  ed.adjust();
  expect(useEditor.getState().recipe).toEqual(image.suggestions.sticker);
  expect(useEditor.getState().phase).toBe("editing");
  ed.undo();
  expect(useEditor.getState().recipe).toEqual(manual);
  expect(useEditor.getState().phase).toBe("editing");
});

test("Manual starts from the untouched image at 100%, centred; undoing it brings the Suggestion back", () => {
  const ed = now();
  ed.openImage({ ...image, suggestions: { sticker: { ...sticker, trim: true, canvas: { width: 512, height: 300 } }, packIcon } });
  ed.manual();
  expect(now().phase).toBe("editing");
  expect(now().recipe).toEqual({ ...sticker, placement: { scalePercent: 100, x: 236, y: 236 } });
  ed.undo();
  expect(now().phase).toBe("suggestion");
  expect(now().recipe?.canvas).toEqual({ width: 512, height: 300 });
});

test("the 512 lock: locking the other side keeps the first one's value, and undo brings the lock back", () => {
  const ed = now();
  ed.openImage(image);
  ed.adjust();
  expect(now().lock).toBe("width");
  ed.commit((r) => ({ ...r, canvas: { width: 512, height: 300 } }));
  ed.lockSide("height");
  expect([now().lock, now().recipe?.canvas]).toEqual(["height", { width: 512, height: 512 }]);
  ed.commit((r) => ({ ...r, canvas: { width: 200, height: 512 } }));
  ed.undo();
  expect([now().lock, now().recipe?.canvas]).toEqual(["height", { width: 512, height: 512 }]);
  ed.undo();
  expect([now().lock, now().recipe?.canvas]).toEqual(["width", { width: 512, height: 300 }]);
});

test("the Crop tool: Apply is one step, Cancel and an untouched box are none, and Undo closes the tool", () => {
  const ed = now();
  ed.openImage(image);
  ed.adjust();
  ed.openCrop();
  expect(now().cropBox).toEqual({ x: 0, y: 0, width: 40, height: 40 });
  ed.applyCrop();
  expect([steps(), now().cropBox]).toEqual([0, null]);
  ed.openCrop();
  ed.setCropBox({ x: 10, y: 5, width: 20, height: 30 });
  ed.undo();
  expect([steps(), now().cropBox, now().recipe?.crop]).toEqual([0, null, null]);
  ed.openCrop();
  ed.setCropBox({ x: 10, y: 5, width: 20, height: 30 });
  ed.applyCrop();
  expect(steps()).toBe(1);
  expect(now().recipe?.crop).toEqual({ x: 10, y: 5, width: 20, height: 30 });
});

test("Apply keeps the box on screen until the cropped pixels are; Cancel and an untouched box close at once", () => {
  const ed = now();
  const box = { x: 10, y: 5, width: 20, height: 30 };
  const onScreen = (current: boolean) => cropOnScreen(now().cropBox, now().appliedBox, current);
  ed.openImage(image);
  ed.openCrop();
  ed.setCropBox(box);
  expect(onScreen(true)).toEqual({ box, live: true });
  ed.applyCrop();
  expect([steps(), onScreen(false), onScreen(true)]).toEqual([1, { box, live: false }, null]);
  // The box still on screen can't reopen the tool.
  ed.setCropBox({ ...box, x: 0 });
  expect([now().cropBox, now().appliedBox]).toEqual([null, box]);
  // The pixels arrived, or never will: it is gone for good.
  ed.endApply();
  expect([steps(), onScreen(false)]).toEqual([1, null]);
  ed.openCrop();
  ed.cancelCrop();
  expect(onScreen(false)).toBe(null);
  ed.openCrop();
  ed.applyCrop();
  expect(onScreen(false)).toBe(null);
});

test("an applied box goes on Undo, on Crop… and when another image opens", () => {
  const ed = now();
  const apply = () => {
    ed.openImage(image);
    ed.openCrop();
    ed.setCropBox({ x: 10, y: 5, width: 20, height: 30 });
    ed.applyCrop();
    expect(now().appliedBox).not.toBe(null);
  };
  for (const end of [ed.undo, ed.openCrop, () => ed.openImage(image)]) {
    apply();
    end();
    expect(now().appliedBox).toBe(null);
  }
});

test("the user can't move the view during a drag, but the app can", () => {
  const ed = now();
  ed.openImage(image);
  ed.setViewport({ width: 800, height: 600 });
  const zoom = () => now().view?.zoom;
  const zoomIn = () => ed.userView((v) => ({ ...v, zoom: 3 }));
  zoomIn();
  expect(zoom()).toBe(3);
  ed.userView("fit");
  expect(now().view).toBe(null);
  ed.openCrop();
  for (const [start, stop] of [
    [() => ed.preview(showing(1)), ed.commitDraft],
    [() => ed.setCropDrag(true), () => ed.setCropDrag(false)],
  ]) {
    ed.setView((v) => ({ ...v, zoom: 2 }));
    start();
    zoomIn();
    ed.userView("fit");
    expect(zoom()).toBe(2);
    ed.setView((v) => ({ ...v, zoom: 4 }));
    expect(zoom()).toBe(4);
    stop();
    zoomIn();
    expect(zoom()).toBe(3);
  }
});

test("a crop drag ends when the tool closes or another image opens", () => {
  const ed = now();
  ed.openImage(image);
  for (const close of [ed.applyCrop, ed.cancelCrop, ed.undo, () => ed.openImage(image)]) {
    ed.openCrop();
    ed.setCropDrag(true);
    expect(now().cropDrag).toBe(true);
    close();
    expect(now().cropDrag).toBe(false);
    // The library may still report the drag of a box that is being closed.
    ed.setCropDrag(true);
    expect(now().cropDrag).toBe(false);
  }
});
