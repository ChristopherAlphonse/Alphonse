import { expect, test } from "bun:test";
import { favicon } from "../markup.ts";

const BADGE = 'cx="19" cy="5"';

test("favicon gives each board its own colour", () => {
  const colours = ["alphonse", "build", "review", "prove"].map(
    (board) => /stroke="(#[0-9a-f]{6})"/.exec(favicon(board, false))?.[1],
  );
  expect(colours.every(Boolean)).toBe(true);
  expect(new Set(colours).size).toBe(4);
});

test("favicon falls back to the alphonse glyph for an unknown board", () => {
  expect(favicon("nope", false)).toBe(favicon("alphonse", false));
});

test("favicon draws the badge only when asked", () => {
  expect(favicon("build", true)).toContain(BADGE);
  expect(favicon("build", false)).not.toContain(BADGE);
});

test("favicon is a complete SVG document", () => {
  const svg = favicon("review", false);
  expect(svg.startsWith("<svg ")).toBe(true);
  expect(svg.endsWith("</svg>")).toBe(true);
});

test("favicon treats an object-prototype name as an unknown board", () => {
  expect(favicon("constructor", false)).toBe(favicon("alphonse", false));
});
