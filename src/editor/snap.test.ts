import { expect, test } from "bun:test";
import { snapContent, snapEdge } from "./snap";

const canvas = { width: 512, height: 300 };
const snap = (x: number, y: number, shift: boolean, alt: boolean, distance = 8) =>
  snapContent({ x, y, width: 101, height: 80 }, canvas, { shift, alt }, distance);

test("no key: whole pixels, no snap", () => {
  expect(snap(1.6, -2.4, false, false)).toEqual({ x: 2, y: -2, guides: { x: [], y: [] } });
});

test("Shift: content edges on Canvas edges, from 8 px away", () => {
  expect(snap(-8, 100, true, false)).toEqual({ x: 0, y: 100, guides: { x: [0], y: [] } });
  expect(snap(9, 215, true, false)).toEqual({ x: 9, y: 220, guides: { x: [], y: [300] } });
  expect(snap(9, 215, true, false, 16).x).toBe(0);
});

test("Alt: centrelines, on the same whole pixel as the Center button", () => {
  expect(snap(200, 111, false, true)).toEqual({ x: 205, y: 110, guides: { x: [256], y: [150] } });
});

test("Shift+Alt: near an edge, the middle of that edge; the nearer edge wins", () => {
  expect(snap(30, 5, true, true)).toEqual({ x: 205, y: 0, guides: { x: [256], y: [0] } });
  expect(snap(409, 40, true, true)).toEqual({ x: 411, y: 110, guides: { x: [512], y: [150] } });
  expect(snap(2, 5, true, true)).toEqual({ x: 0, y: 110, guides: { x: [0], y: [150] } });
  expect(snap(100, 100, true, true).guides).toEqual({ x: [], y: [] });
});

test("a Canvas edge snaps to the nearer content edge only with Shift", () => {
  expect(snapEdge(93.4, [10, 100], [1, 512], true, 8)).toEqual({ at: 100, snapped: true });
  expect(snapEdge(93.4, [10, 100], [1, 512], false, 8)).toEqual({ at: 93, snapped: false });
  expect(snapEdge(50, [10, 100], [1, 512], true, 8)).toEqual({ at: 50, snapped: false });
});

test("a Canvas edge doesn't snap to an image edge the Canvas can't reach", () => {
  // Canvas width 500, image edge at 515: the Canvas stops at 512.
  expect(snapEdge(510, [15, 515], [1, 512], true, 8)).toEqual({ at: 510, snapped: false });
});
