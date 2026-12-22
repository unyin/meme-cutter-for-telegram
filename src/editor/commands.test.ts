import { beforeEach, expect, mock, test } from "bun:test";
import { recipe } from "./recipe.fixture";

mock.module("@tauri-apps/api/core", () => ({ invoke: async () => null }));
mock.module("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));
mock.module("@tauri-apps/api/webview", () => ({ getCurrentWebview: () => ({}) }));
mock.module("@tauri-apps/plugin-dialog", () => ({ open: async () => null, confirm: async () => false }));

const { onKeyDown, turn, undoOrRedo } = await import("./commands");
const { labelWheel, zooms } = await import("./scroll");
const { useEditor } = await import("./store");

const image = { id: 1, fileName: "a.png", width: 40, height: 20, trimBoxes: [{ x: 0, y: 0, width: 40, height: 20 }], suggestions: { sticker: recipe, packIcon: recipe }, notes: [] };

const now = () => useEditor.getState();
/** Whether the key was kept from macOS (`preventDefault`). */
const press = (key: string, more: Partial<KeyboardEvent> = {}) => {
  let kept = false;
  onKeyDown({ key, target: null, preventDefault: () => (kept = true), ...more } as KeyboardEvent);
  return kept;
};

globalThis.Element ??= class {} as typeof Element;

beforeEach(() => {
  useEditor.setState({ draft: null, cropBox: null, loading: false });
  now().openImage(image);
});

test("arrows nudge by 1, with Shift by 10, and only while editing", () => {
  press("ArrowRight");
  expect(now().recipe?.placement.x).toBe(0);
  now().adjust();
  press("ArrowRight");
  press("ArrowUp", { shiftKey: true });
  press("ArrowLeft", { metaKey: true });
  expect(now().recipe?.placement).toEqual({ scalePercent: 100, x: 1, y: -10 });
});

test("Enter applies the Crop and Esc cancels it; the arrows do nothing meanwhile", () => {
  now().adjust();
  now().openCrop();
  press("ArrowRight");
  expect(press("Escape")).toBe(true);
  expect([now().cropBox, now().recipe]).toEqual([null, recipe]);
  now().openCrop();
  now().setCropBox({ x: 0, y: 0, width: 10, height: 10 });
  expect(press("Enter")).toBe(true);
  expect(now().recipe?.crop).toEqual({ x: 0, y: 0, width: 10, height: 10 });
});

test("turning the image from the Suggestion starts editing; the Crop tool blocks it", () => {
  turn("right");
  expect([now().phase, now().recipe?.orientation.quarterTurns]).toEqual(["editing", 1]);
  now().openCrop();
  turn("right");
  expect(now().recipe?.orientation.quarterTurns).toBe(1);
});

test("Undo means the typing only while something is typed in a box", () => {
  const typed: string[] = [];
  const real = globalThis.document;
  const focus = (typing: boolean) => {
    const activeElement = { matches: (selector: string) => typing && selector === "[data-typing]" };
    globalThis.document = { activeElement, execCommand: (command: string) => typed.push(command) } as unknown as Document;
  };
  turn("right");
  focus(true);
  undoOrRedo("undo");
  expect([typed, now().recipe?.orientation.quarterTurns]).toEqual([["undo"], 1]);
  focus(false);
  undoOrRedo("undo");
  expect([typed, now().recipe?.orientation.quarterTurns]).toEqual([["undo"], 0]);
  globalThis.document = real;
});

test("Automatic: a wheel zooms and a trackpad pans; Manual: both pan. Pinch and Cmd always zoom", () => {
  expect(zooms({ source: "wheel", cmd: false }, "automatic")).toBe(true);
  expect(zooms({ source: "touch", cmd: false }, "automatic")).toBe(false);
  expect(zooms({ source: "wheel", cmd: false }, "manual")).toBe(false);
  for (const mode of ["automatic", "manual"] as const) {
    expect(zooms({ source: "pinch", cmd: false }, mode)).toBe(true);
    expect(zooms({ source: "touch", cmd: true }, mode)).toBe(true);
  }
});

test("Windows and Linux: the wheel's numbers tell a notched wheel from a trackpad", () => {
  const wheel = { deltaX: 0, deltaY: 100, wheelDeltaY: -120, ctrlKey: false };
  expect(labelWheel(wheel)).toMatchObject({ source: "wheel", notches: -1 });
  expect(labelWheel({ ...wheel, deltaY: 13, wheelDeltaY: -39 })).toMatchObject({ source: "touch", dy: -13 });
  expect(labelWheel({ ...wheel, deltaX: 4 }).source).toBe("touch");
  expect(labelWheel({ ...wheel, deltaY: -4, wheelDeltaY: 12, ctrlKey: true })).toMatchObject({ source: "pinch", notches: 0.4 });
});
