import { expect, test } from "bun:test";
import { fitScale } from "@/board/canvas/fit-scale.ts";
import { MIN_ZOOM } from "@/store/state.ts";

const canvas = (width: number, height: number) => ({ width, height });

test("lanes that fit with room to spare are shown at full size", () => {
  expect(fitScale(canvas(1400, 900), canvas(1000, 400))).toBe(1);
});

test("lanes wider than the canvas shrink to its width less the side padding", () => {
  expect(fitScale(canvas(1056, 2000), canvas(2000, 400))).toBe(0.5);
});

test("lanes taller than the canvas shrink to its height less the room for the ask bar", () => {
  expect(fitScale(canvas(4000, 600), canvas(1000, 800))).toBe(0.5);
});

test("the fit never shrinks below the smallest zoom", () => {
  expect(fitScale(canvas(300, 300), canvas(5000, 5000))).toBe(MIN_ZOOM);
});

test("empty lanes, before the first render, fit at full size", () => {
  expect(fitScale(canvas(1400, 900), canvas(0, 0))).toBe(1);
});
