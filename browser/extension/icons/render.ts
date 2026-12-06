#!/usr/bin/env bun
// Draws icon.svg (a disc cut by three curved gaps) into transparent PNGs at the sizes Chrome wants. Run: bun render.ts
import { deflateSync } from "node:zlib";

const SIZES = [16, 32, 48, 128];
const VIEWBOX = 100;
const CENTER = VIEWBOX / 2;
const CURVE_SAMPLES = 160;
const SUBSAMPLES = 4; // per axis, so each pixel's edge is smoothed from 16 samples
const OPAQUE = 255;
const DEGREES_PER_HALF_TURN = 180;
const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
const COLOR_TYPE_RGBA = 6;
const BIT_DEPTH = 8;
const FILTER_NONE = 0;
const BYTES_PER_PIXEL = 4;

const here = import.meta.dir;
const svg = await Bun.file(`${here}/icon.svg`).text();

function fromSvg(pattern: RegExp, what: string): string {
  const found = pattern.exec(svg)?.[1];
  if (found === undefined) {
    throw new Error(`icon.svg: could not find ${what}`);
  }
  return found;
}

const radius = Number(fromSvg(/<circle[^>]* r="([\d.]+)"/, "the disc radius"));
const gapRadius = Number(fromSvg(/stroke-width="([\d.]+)"/, "the gap width")) / 2;
const fill = fromSvg(/<circle[^>]* fill="#([0-9a-f]{6})"/i, "the disc color");
const rgb = [0, 2, 4].map((at) => Number.parseInt(fill.slice(at, at + 2), 16));
const numbers = (fromSvg(/<path id="g" d="M([^"]+)"/, "the gap curve").match(/[\d.]+/g) ?? []).map(
  Number,
);
const [p0, p1, p2, p3] = [0, 2, 4, 6].map((at): [number, number] => [
  numbers[at] ?? Number.NaN,
  numbers[at + 1] ?? Number.NaN,
]);
const turns = [0, ...[...svg.matchAll(/rotate\((\d+) 50 50\)/g)].map((m) => Number(m[1]))];
if ([...numbers.slice(0, 8), radius, gapRadius].some(Number.isNaN) || numbers.length < 8) {
  throw new Error("icon.svg: the gap curve needs four points, and the disc and gap need numbers");
}

type Point = [number, number];
const cubic = (t: number): Point => {
  const u = 1 - t;
  const weights = [u ** 3, 3 * u * u * t, 3 * u * t * t, t ** 3];
  return [0, 1].map((axis) =>
    [p0, p1, p2, p3].reduce((sum, p, i) => sum + (weights[i] ?? 0) * (p[axis] ?? 0), 0),
  ) as Point;
};
const turn = ([x, y]: Point, degrees: number): Point => {
  const angle = (degrees * Math.PI) / DEGREES_PER_HALF_TURN;
  const [dx, dy] = [x - CENTER, y - CENTER];
  return [
    CENTER + dx * Math.cos(angle) - dy * Math.sin(angle),
    CENTER + dx * Math.sin(angle) + dy * Math.cos(angle),
  ];
};
const gapLine: Point[] = turns.flatMap((degrees) =>
  Array.from({ length: CURVE_SAMPLES + 1 }, (_, i) => turn(cubic(i / CURVE_SAMPLES), degrees)),
);

const squaredDistance = (x: number, y: number, [px, py]: Point) => (x - px) ** 2 + (y - py) ** 2;
const insideDisc = (x: number, y: number) => squaredDistance(x, y, [CENTER, CENTER]) <= radius ** 2;
const insideGap = (x: number, y: number) =>
  gapLine.some((point) => squaredDistance(x, y, point) <= gapRadius ** 2);

/** The share of a pixel covered by the shape, as a byte. */
function coverage(px: number, py: number, size: number): number {
  let hits = 0;
  for (let sy = 0; sy < SUBSAMPLES; sy++) {
    for (let sx = 0; sx < SUBSAMPLES; sx++) {
      const x = ((px + (sx + 0.5) / SUBSAMPLES) / size) * VIEWBOX;
      const y = ((py + (sy + 0.5) / SUBSAMPLES) / size) * VIEWBOX;
      if (insideDisc(x, y) && !insideGap(x, y)) {
        hits++;
      }
    }
  }
  return Math.round((hits / (SUBSAMPLES * SUBSAMPLES)) * OPAQUE);
}

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let bit = 0; bit < 8; bit++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return c >>> 0;
});
const crc32 = (bytes: Uint8Array) =>
  (bytes.reduce((c, byte) => (crcTable[(c ^ byte) & 0xff] ?? 0) ^ (c >>> 8), 0xffffffff) ^
    0xffffffff) >>>
  0;

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(new TextEncoder().encode(type), 4);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

function png(size: number): Uint8Array {
  const rowBytes = size * BYTES_PER_PIXEL + 1;
  const rows = new Uint8Array(size * rowBytes);
  for (let y = 0; y < size; y++) {
    rows[y * rowBytes] = FILTER_NONE;
    for (let x = 0; x < size; x++) {
      rows.set([...rgb, coverage(x, y, size)], y * rowBytes + 1 + x * BYTES_PER_PIXEL);
    }
  }
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, size);
  view.setUint32(4, size);
  header.set([BIT_DEPTH, COLOR_TYPE_RGBA, 0, 0, 0], 8);
  const parts = [
    new Uint8Array(PNG_SIGNATURE),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", new Uint8Array()),
  ];
  return Uint8Array.from(parts.flatMap((part) => [...part]));
}

await Promise.all(SIZES.map((size) => Bun.write(`${here}/${size}.png`, png(size))));
