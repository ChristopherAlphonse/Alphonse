#!/usr/bin/env bun
import { deflateSync } from "node:zlib";

// oxlint-disable id-length -- x, y, t, u and n are the names of the geometry and CRC math here
// oxlint-disable no-magic-numbers -- these tables are where the icon sizes and PNG signature bytes get their names
const SIZES = [16, 32, 48, 128];
const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
// oxlint-enable no-magic-numbers
const VIEWBOX = 100;
const CENTER = VIEWBOX / 2;
const CURVE_SAMPLES = 160;
const SUBSAMPLES = 4;
const OPAQUE = 255;
const DEGREES_PER_HALF_TURN = 180;
const COLOR_TYPE_RGBA = 6;
const BIT_DEPTH = 8;
const FILTER_NONE = 0;
const BYTES_PER_PIXEL = 4;
const HEX_RADIX = 16;
const HEX_DIGITS_PER_CHANNEL = 2;
const RGB_CHANNELS = 3;
const CURVE_POINTS = 4;
const COORDINATES_PER_POINT = 2;
const CURVE_NUMBERS = CURVE_POINTS * COORDINATES_PER_POINT;
const Y_OFFSET = 1;
const CUBIC = 3;
const PIXEL_CENTER = 0.5;
const BYTE_VALUES = 256;
const BITS_PER_BYTE = 8;
const BYTE_MASK = 0xff;
const CRC32_POLYNOMIAL = 0xedb88320;
const CRC32_ALL_ONES = 0xffffffff;
const UINT32_BYTES = 4;
const CHUNK_TYPE_OFFSET = UINT32_BYTES;
const CHUNK_DATA_OFFSET = CHUNK_TYPE_OFFSET + UINT32_BYTES;
const CHUNK_OVERHEAD = CHUNK_DATA_OFFSET + UINT32_BYTES;
const IHDR_BYTES = 13;
const IHDR_HEIGHT_OFFSET = UINT32_BYTES;
const IHDR_FORMAT_OFFSET = IHDR_HEIGHT_OFFSET + UINT32_BYTES;
const FILTER_BYTE = 1;
const RADII_PER_WIDTH = 2;

const here = import.meta.dir;
const svg = await Bun.file(`${here}/icon.svg`).text();

function fromSvg(pattern: RegExp, what: string): string {
  const [, found] = pattern.exec(svg) ?? [];
  if (found === undefined) {
    throw new Error(`icon.svg: could not find ${what}`);
  }
  return found;
}

const radius = Number(fromSvg(/<circle[^>]* r="([\d.]+)"/, "the disc radius"));
const gapRadius = Number(fromSvg(/stroke-width="([\d.]+)"/, "the gap width")) / RADII_PER_WIDTH;
const fill = fromSvg(/<circle[^>]* fill="#([0-9a-f]{6})"/i, "the disc color");
const rgb = Array.from({ length: RGB_CHANNELS }, (_, channel) => {
  const at = channel * HEX_DIGITS_PER_CHANNEL;
  return Number.parseInt(fill.slice(at, at + HEX_DIGITS_PER_CHANNEL), HEX_RADIX);
});
const numbers = (fromSvg(/<path id="g" d="M([^"]+)"/, "the gap curve").match(/[\d.]+/g) ?? []).map(
  Number,
);
const curve = Array.from({ length: CURVE_POINTS }, (_, point): [number, number] => {
  const at = point * COORDINATES_PER_POINT;
  return [numbers[at] ?? Number.NaN, numbers[at + Y_OFFSET] ?? Number.NaN];
});
const turns = [
  0,
  ...[...svg.matchAll(/rotate\((\d+) 50 50\)/g)].map(([, degrees]) => Number(degrees)),
];
const isMalformed =
  [...numbers.slice(0, CURVE_NUMBERS), radius, gapRadius].some(Number.isNaN) ||
  numbers.length < CURVE_NUMBERS;
if (isMalformed) {
  throw new Error("icon.svg: the gap curve needs four points, and the disc and gap need numbers");
}

type Point = [number, number];
const cubic = (t: number): Point => {
  const u = 1 - t;
  const weights = [u ** CUBIC, CUBIC * u * u * t, CUBIC * u * t * t, t ** CUBIC];
  const blend = (axis: 0 | 1) => curve.reduce((sum, p, i) => sum + (weights[i] ?? 0) * p[axis], 0);
  return [blend(0), blend(1)];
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

function coverage(px: number, py: number, size: number): number {
  let hits = 0;
  for (let sy = 0; sy < SUBSAMPLES; sy++) {
    for (let sx = 0; sx < SUBSAMPLES; sx++) {
      const x = ((px + (sx + PIXEL_CENTER) / SUBSAMPLES) / size) * VIEWBOX;
      const y = ((py + (sy + PIXEL_CENTER) / SUBSAMPLES) / size) * VIEWBOX;
      const isInk = insideDisc(x, y) && !insideGap(x, y);
      if (isInk) {
        hits++;
      }
    }
  }
  return Math.round((hits / (SUBSAMPLES * SUBSAMPLES)) * OPAQUE);
}

const crcTable = Array.from({ length: BYTE_VALUES }, (_, n) => {
  let c = n;
  for (let bit = 0; bit < BITS_PER_BYTE; bit++) {
    c = c & 1 ? CRC32_POLYNOMIAL ^ (c >>> 1) : c >>> 1;
  }
  return c >>> 0;
});
const crc32 = (bytes: Uint8Array) =>
  (bytes.reduce(
    (c, byte) => (crcTable[(c ^ byte) & BYTE_MASK] ?? 0) ^ (c >>> BITS_PER_BYTE),
    CRC32_ALL_ONES,
  ) ^
    CRC32_ALL_ONES) >>>
  0;

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(CHUNK_OVERHEAD + data.length);
  const view = new DataView(out.buffer);
  const crcOffset = CHUNK_DATA_OFFSET + data.length;
  view.setUint32(0, data.length);
  out.set(new TextEncoder().encode(type), CHUNK_TYPE_OFFSET);
  out.set(data, CHUNK_DATA_OFFSET);
  view.setUint32(crcOffset, crc32(out.subarray(CHUNK_TYPE_OFFSET, crcOffset)));
  return out;
}

function png(size: number): Uint8Array {
  const rowBytes = FILTER_BYTE + size * BYTES_PER_PIXEL;
  const rows = new Uint8Array(size * rowBytes);
  for (let y = 0; y < size; y++) {
    rows[y * rowBytes] = FILTER_NONE;
    for (let x = 0; x < size; x++) {
      rows.set([...rgb, coverage(x, y, size)], y * rowBytes + FILTER_BYTE + x * BYTES_PER_PIXEL);
    }
  }
  const header = new Uint8Array(IHDR_BYTES);
  const view = new DataView(header.buffer);
  view.setUint32(0, size);
  view.setUint32(IHDR_HEIGHT_OFFSET, size);
  header.set([BIT_DEPTH, COLOR_TYPE_RGBA, 0, 0, 0], IHDR_FORMAT_OFFSET);
  const parts = [
    new Uint8Array(PNG_SIGNATURE),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", new Uint8Array()),
  ];
  return Uint8Array.from(parts.flatMap((part) => [...part]));
}

await Promise.all(SIZES.map((size) => Bun.write(`${here}/${size}.png`, png(size))));
