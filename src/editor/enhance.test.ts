import { expect, test } from "bun:test";
import type { EnhanceFactor } from "@/bindings/EnhanceFactor";
import type { Output } from "@/bindings/Output";
import rows from "./enhance.fixture.json";
import { enhanceTimes, validEnhance } from "./enhance";

test("the rules are the ones Rust has", () => {
  for (const { output, size, factors } of rows) {
    const all: EnhanceFactor[] = ["suggested", "x2", "x4", "x8", "x16"];
    const ours = all.map((factor) => enhanceTimes({ on: true, factor }, { width: 1, height: size }, output as Output));
    expect({ output, size, factors: ours }).toEqual({ output, size, factors });
  }
});

test("a size that is large enough turns Enhance off and keeps the picked factor; a factor it rules out is forgotten", () => {
  const of = (size: number, on: boolean, factor: EnhanceFactor) => validEnhance({ on, factor }, { width: size, height: 9 }, "sticker");
  expect(of(512, true, "x4")).toEqual({ on: false, factor: "x4" });
  expect(of(300, true, "x4")).toEqual({ on: true, factor: "x4" });
  expect(of(300, true, "x16")).toEqual({ on: true, factor: "suggested" });
  expect(of(256, false, "x16")).toEqual({ on: false, factor: "x16" });
});
