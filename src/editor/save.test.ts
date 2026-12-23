import { beforeEach, expect, mock, test } from "bun:test";
import type { SaveRequest } from "@/bindings/SaveRequest";
import type { SaveResult } from "@/bindings/SaveResult";
import { recipe } from "./recipe.fixture";

let results: SaveResult[] = [];
let agree = false;
let replaced: boolean[] = [];
let asked = 0;

mock.module("@tauri-apps/api/core", () => ({
  invoke: async (_: string, { request }: { request: SaveRequest }) => {
    replaced.push(request.replace);
    return results.shift();
  },
}));
mock.module("@tauri-apps/plugin-dialog", () => ({
  open: async () => null,
  confirm: async () => {
    asked++;
    return agree;
  },
}));

const { canSave, cardDetail, defaultName, kb, overhangWarning, saveFile } = await import("./save");

const request = { imageId: 1, recipe, format: "webp", folder: "/tmp", name: "a" } as const;

beforeEach(() => {
  [results, agree, replaced, asked] = [[], false, [], 0];
});

test("the default name is the original's without its extension, and never leads to another folder", () => {
  expect(defaultName("meme.jpg")).toBe("meme");
  expect(defaultName("a.b (2).jpg")).toBe("a.b (2)");
  expect(defaultName("Pasted image")).toBe("Pasted image");
  expect(defaultName(".hidden")).toBe(".hidden");
  expect(defaultName("22:57\\x/y.png")).toBe("22-57-x-y");
});

test("a card says how it was encoded, or why it can't be saved", () => {
  const cap = 512_000;
  expect(cardDetail({ size: 100, cap, quality: null }, "png")).toBe("Lossless");
  expect(cardDetail({ size: 100, cap, quality: 87 }, "webp")).toBe("Lossy, quality 87");
  expect(cardDetail({ size: 512_001, cap, quality: null }, "png")).toBe("Too large for Telegram (513 KB, max 512 KB). Save as WebP.");
  expect(cardDetail({ error: "broken" }, "png")).toBe("broken");
  expect([canSave({ size: cap, cap, quality: null }), canSave({ size: cap + 1, cap, quality: null }), canSave(undefined), canSave({ error: "" })]).toEqual([true, false, false, false]);
  expect(kb(1)).toBe("1 KB");
});

test("the warning counts only the edges the content hangs past", () => {
  expect(overhangWarning({ top: 0, right: 0, bottom: 0, left: 0 })).toBeNull();
  expect(overhangWarning({ top: 12, right: 0, bottom: 0, left: 3 })).toBe("The image hangs past the Canvas and will be cut off: top 12 px, left 3 px.");
});

test("a new file and the original image are never asked about", async () => {
  results = ["saved", "isSource"];
  expect(await saveFile(request)).toBe("saved");
  expect(await saveFile(request)).toBe("isSource");
  expect([asked, replaced]).toEqual([0, [false, false]]);
});

test("another file is replaced only after a yes", async () => {
  results = ["exists"];
  expect(await saveFile(request)).toBe("cancelled");
  expect(replaced).toEqual([false]);
  agree = true;
  results = ["exists", "saved"];
  expect(await saveFile(request)).toBe("saved");
  expect([asked, replaced]).toEqual([2, [false, false, true]]);
});
