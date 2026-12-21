import { expect, test } from "bun:test";
import type { OpenedImage } from "@/bindings/OpenedImage";
import { useEditor } from "./store";

const image: OpenedImage = {
  fileName: "test.png",
  width: 40,
  height: 40,
  frameCount: 1,
  recipe: {
    output: "sticker",
    frame: 0,
    orientation: { quarterTurns: 0, mirrored: false },
    crop: null,
    enhance: { on: false, factor: "suggested" },
    removeBackground: null,
    trim: false,
    canvas: { width: 512, height: 512 },
    placement: { scalePercent: 100, x: 0, y: 0 },
  },
};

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
