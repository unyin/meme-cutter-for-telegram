// When Enhance is offered and by which factor (spec 6.8). The same rules as src-tauri/src/enhance.rs, which
// writes the file enhance.test.ts compares them with.
import type { Enhance } from "@/bindings/Enhance";
import type { EnhanceFactor } from "@/bindings/EnhanceFactor";
import type { Output } from "@/bindings/Output";

type Size = { width: number; height: number };

/** The longest side the content should reach; the same as `target` in src-tauri/src/suggestion.rs. */
export const TARGET: Record<Output, number> = { sticker: 512, packIcon: 100 };

export const FACTORS: { factor: EnhanceFactor; times: number }[] = [
  { factor: "x2", times: 2 },
  { factor: "x4", times: 4 },
  { factor: "x8", times: 8 },
  { factor: "x16", times: 16 },
];
/** 8× and 16× take two passes; the other places with this limit are named beside it in src-tauri/src/enhance.rs. */
export const MAX_FOR_TWO_PASSES = 256;

const longest = ({ width, height }: Size) => Math.max(width, height);

/** How many times the factor the user picked enlarges; `undefined` while it is the suggested one. */
const pickedTimes = ({ factor }: Enhance) => FACTORS.find((f) => f.factor === factor)?.times;

/** The smallest factor that reaches the target, else the biggest; `null` when the image is large enough already. */
export function suggestedTimes(size: Size, output: Output): number | null {
  const [side, target] = [longest(size), TARGET[output]];
  if (side >= target) return null;
  return FACTORS.find(({ times }) => side * times >= target)?.times ?? 16;
}

/** Whether this many times is within what the scaler takes. */
export const timesAllowed = (size: Size, times: number) => times <= 4 || longest(size) <= MAX_FOR_TWO_PASSES;

/** How much Enhance enlarges an image of this size; 1 when it is off or not offered. */
export function enhanceTimes(enhance: Enhance, size: Size, output: Output): number {
  const suggested = enhance.on ? suggestedTimes(size, output) : null;
  if (suggested === null) return 1;
  const picked = pickedTimes(enhance);
  return picked && timesAllowed(size, picked) ? picked : suggested;
}

/** Off once the image is large enough, and back to the suggested factor when the size rules out the picked one. */
export function validEnhance(enhance: Enhance, size: Size, output: Output): Enhance {
  if (suggestedTimes(size, output) === null) return enhance.on ? { ...enhance, on: false } : enhance;
  const picked = pickedTimes(enhance);
  return picked && !timesAllowed(size, picked) ? { ...enhance, factor: "suggested" } : enhance;
}
