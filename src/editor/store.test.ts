import { beforeEach, expect, test } from "bun:test";
import type { OpenedImage } from "@/bindings/OpenedImage";
import type { Recipe } from "@/bindings/Recipe";
import { hasEdits, useEditor } from "./store";

const sticker: Recipe = {
  output: "sticker",
  frame: 0,
  orientation: { quarterTurns: 0, mirrored: false },
  crop: null,
  enhance: { on: false, factor: "suggested" },
  removeBackground: null,
  trim: false,
  canvas: { width: 512, height: 512 },
  placement: { scalePercent: 100, x: 0, y: 0 },
};
const packIcon: Recipe = { ...sticker, output: "packIcon", canvas: { width: 100, height: 100 }, placement: { scalePercent: 50, x: 40, y: 40 } };

const image: OpenedImage = {
  id: 1,
  fileName: "test.png",
  width: 40,
  height: 40,
  frameCount: 6,
  suggestions: { sticker, packIcon },
  notes: [],
};

beforeEach(() => useEditor.setState({ image: null, recipe: null, phase: "suggestion", notice: null, draftFrame: null }));

test("each commit is one undo step; UI state is not history", () => {
  const ed = useEditor.getState();
  ed.openImage(image);
  ed.startEditing();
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
  ed.startEditing();
  ed.commit((r) => ({ ...r, trim: true }));
  ed.openImage(image);
  expect(useEditor.temporal.getState().pastStates.length).toBe(0);
  expect(useEditor.getState().phase).toBe("suggestion");
});

test("Revert to Suggestion hides the inspector; undoing it brings the edits and the inspector back", () => {
  const ed = useEditor.getState();
  ed.openImage(image);
  ed.startEditing();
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
  ed.startEditing();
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
  ed.startEditing();
  ed.setFrame(3);
  ed.setOutput("sticker");
  expect(useEditor.getState().recipe).toEqual({ ...packIcon, frame: 3, output: "sticker", canvas: { width: 512, height: 512 } });
  ed.revertToSuggestion();
  expect(useEditor.getState().recipe).toBe(sticker);
});

test("after Adjust with no edits, switching the output shows its Suggestion and keeps the inspector open", () => {
  const ed = useEditor.getState();
  ed.openImage(image);
  ed.startEditing();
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
  ed.startEditing();
  ed.setFrame(1);
  ed.setFrame(0);
  expect(useEditor.getState().recipe).not.toBe(sticker);
  expect(hasEdits(useEditor.getState())).toBe(false);
  ed.setOutput("packIcon");
  expect(useEditor.getState().recipe).toBe(packIcon);
  useEditor.temporal.getState().undo();
  useEditor.temporal.getState().undo();
  expect(useEditor.getState().recipe?.frame).toBe(1);
  expect(hasEdits(useEditor.getState())).toBe(true);
  useEditor.getState().revertToSuggestion();
  expect(useEditor.getState().recipe).toBe(sticker);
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
  ed.startEditing();
  expect(hasEdits(useEditor.getState())).toBe(false);
  ed.setFrame(1);
  expect(hasEdits(useEditor.getState())).toBe(true);
  useEditor.temporal.getState().undo();
  expect(hasEdits(useEditor.getState())).toBe(false);
});

test("a frame change keeps every edit and is one undo step, however far the slider was dragged", () => {
  const ed = useEditor.getState();
  ed.openImage(image);
  ed.startEditing();
  ed.commit((r) => ({ ...r, trim: true, placement: { scalePercent: 30, x: 7, y: -3 } }));
  [1, 2, 3, 4].forEach(ed.previewFrame);
  expect(useEditor.temporal.getState().pastStates.length).toBe(1);
  ed.setFrame(4);
  const { recipe, draftFrame } = useEditor.getState();
  expect(draftFrame).toBe(null);
  expect(recipe).toEqual({ ...sticker, frame: 4, trim: true, placement: { scalePercent: 30, x: 7, y: -3 } });
  expect(useEditor.temporal.getState().pastStates.length).toBe(2);
  ed.setFrame(4);
  expect(useEditor.temporal.getState().pastStates.length).toBe(2);
});
