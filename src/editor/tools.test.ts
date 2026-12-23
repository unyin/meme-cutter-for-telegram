// Changes that have to wait for a tool, with Rust's answers made up.
import { beforeEach, expect, mock, test } from "bun:test";
import type { OpenedImage } from "@/bindings/OpenedImage";
import type { PixelRect } from "@/bindings/PixelRect";
import type { Recipe } from "@/bindings/Recipe";
import { recipe } from "./recipe.fixture";

let runs: Recipe[] = [];
let answer: (r: Recipe) => PixelRect = () => box;
const box = { x: 5, y: 5, width: 20, height: 10 };

mock.module("@tauri-apps/api/core", () => ({
  Channel: class {},
  invoke: async (_command: string, { recipe }: { recipe: Recipe }) => {
    runs.push(recipe);
    return answer(recipe);
  },
}));

const { useEditor } = await import("./store");
const { contentRect, withRemoveBackground } = await import("./geometry");

const sticker: Recipe = { ...recipe, trim: true };
const image: OpenedImage = {
  id: 1, fileName: "a.png", width: 300, height: 300, trimBoxes: Array(3).fill({ x: 0, y: 0, width: 300, height: 300 }),
  suggestions: { sticker, packIcon: { ...sticker, output: "packIcon" } }, notes: [],
};
const now = () => useEditor.getState();
const steps = () => useEditor.temporal.getState().pastStates.length;
const cutOut = (on: boolean) => (r: Recipe) => withRemoveBackground(now().image!, r, on ? { keepText: true, edge: 0 } : null);
const enhance = (r: Recipe): Recipe => ({ ...r, enhance: { ...r.enhance, on: true } });
const crop = (r: Recipe): Recipe => ({ ...r, crop: { x: 0, y: 0, width: 200, height: 200 } });

beforeEach(() => {
  now().openImage(image);
  now().setNotice(null);
  [runs, answer] = [[], () => box];
});

test("nothing changes until the tool is done, then all of it does, in one undo step", async () => {
  const done = now().commit(cutOut(true));
  expect(now().loading).toBe(true);
  expect(now().recipe).toBe(sticker);
  await done;
  expect(now().loading).toBe(false);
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

test("no subject: a note, and turning it on changes nothing", async () => {
  answer = () => {
    throw "No subject found";
  };
  await now().commit(cutOut(true));
  expect(now().notice).toEqual({ kind: "note", text: "No subject found" });
  expect([now().recipe, steps(), now().loading]).toEqual([sticker, 0, false]);
});

test("a crop that leaves no subject turns Remove background off, in the same step", async () => {
  await now().commit(cutOut(true));
  answer = () => {
    throw "No subject found";
  };
  await now().commit(crop);
  expect(now().recipe).toMatchObject({ removeBackground: null, crop: { width: 200 } });
  expect(steps()).toBe(2);
});

test("Enhance that fails says so and leaves the image as it was; one that was on goes off with the crop kept", async () => {
  await now().commit(enhance);
  expect(now().recipe!.enhance.on).toBe(true);
  answer = () => {
    throw "Enhance failed";
  };
  await now().commit(crop);
  expect(now().notice).toEqual({ kind: "error", text: "Enhance failed" });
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
