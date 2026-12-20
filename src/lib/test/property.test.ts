import { expect, test } from "bun:test";
import { pathMatches } from "../../job/state.ts";
import { formatJson, stripJsonc } from "../json.ts";
import { forAll, integer, pick, type Random, randomOf } from "./property.ts";

const CASES = 150;
const SEED = 20261219;
const MAX_DEPTH = 4;
const MAX_STRING_LENGTH = 12;
const MAX_KEY_LENGTH = 6;
const MAX_ARRAY_LENGTH = 5;
const MAX_OBJECT_LENGTH = 4;
const NUMBER_RANGE = 1000;
const FRACTION_SCALE = 100;
const HALF = 0.5;
const PATH_PARTS_MIN = 1;
const PATH_PARTS_MAX = 3;
const PATH_SEGMENT_MIN = 1;
const PATH_SEGMENT_MAX = 8;
const ALPHABET = ["a", "Z", "0", " ", '"', "\\", "\n", "\t", "\u0001", "é", "😀"];
const PATH_START = "abcdefghijklmnopqrstuvwxyz".split("");
const PATH_REST = "abcdefghijklmnopqrstuvwxyz0123456789._-".split("");

function randomString(random: Random, maxLength: number): string {
  const length = integer(random, 0, maxLength);
  let out = "";
  for (let index = 0; index < length; index++) {
    out += pick(random, ALPHABET);
  }
  return out;
}

const leafKinds: readonly ((random: Random) => unknown)[] = [
  () => null,
  (random) => random() < HALF,
  (random) => integer(random, -NUMBER_RANGE, NUMBER_RANGE),
  (random) => integer(random, -NUMBER_RANGE, NUMBER_RANGE) / FRACTION_SCALE,
  (random) => randomString(random, MAX_STRING_LENGTH),
];

function jsonValue(random: Random, depth = MAX_DEPTH): unknown {
  if (depth <= 0) {
    return pick(random, leafKinds)(random);
  }
  const kind = integer(random, 0, 2);
  if (kind === 0) {
    return pick(random, leafKinds)(random);
  }
  if (kind === 1) {
    const length = integer(random, 0, MAX_ARRAY_LENGTH);
    return Array.from({ length }, () => jsonValue(random, depth - 1));
  }
  const length = integer(random, 0, MAX_OBJECT_LENGTH);
  const entries: [string, unknown][] = [];
  for (let index = 0; index < length; index++) {
    entries.push([randomString(random, MAX_KEY_LENGTH), jsonValue(random, depth - 1)]);
  }
  return Object.fromEntries(entries);
}

function scrambleKeys(value: unknown, random: Random): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => scrambleKeys(item, random));
  }
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value);
    for (let index = entries.length - 1; index > 0; index--) {
      const target = integer(random, 0, index);
      const current = entries[index];
      const other = entries[target];
      if (current === undefined || other === undefined) {
        continue;
      }
      entries[index] = other;
      entries[target] = current;
    }
    return Object.fromEntries(entries.map(([key, item]) => [key, scrambleKeys(item, random)]));
  }
  return value;
}

function randomPathSegment(random: Random): string {
  const length = integer(random, PATH_SEGMENT_MIN, PATH_SEGMENT_MAX);
  let out = pick(random, PATH_START);
  for (let index = 1; index < length; index++) {
    out += pick(random, PATH_REST);
  }
  return out;
}

function randomPath(random: Random): string {
  const count = integer(random, PATH_PARTS_MIN, PATH_PARTS_MAX);
  return Array.from({ length: count }, () => randomPathSegment(random)).join("/");
}

test("forAll is deterministic and reports the seed and failing value", () => {
  const left = randomOf(7);
  const right = randomOf(7);
  expect(Array.from({ length: 5 }, left)).toEqual(Array.from({ length: 5 }, right));
  expect(() =>
    forAll(
      "always fails",
      () => 3,
      () => {
        throw new Error("hit 3");
      },
      { cases: 5, seed: 7 },
    ),
  ).toThrow("always fails: seed 7, case 0: hit 3; value 3");
});

test("formatJson round-trips arbitrary JSON values in compact and pretty forms", () => {
  forAll(
    "formatJson round-trip",
    (random) => jsonValue(random),
    (value) => {
      expect(JSON.parse(formatJson(value))).toEqual(value);
      expect(JSON.parse(formatJson(value, { indent: 2, sortKeys: true }))).toEqual(value);
    },
    { cases: CASES, seed: SEED },
  );
});

test("formatJson with sortKeys ignores object key insertion order", () => {
  forAll(
    "formatJson sorted keys",
    (random) => {
      const value = jsonValue(random);
      return { value, scrambled: scrambleKeys(value, random) };
    },
    ({ value, scrambled }) => {
      expect(formatJson(value, { sortKeys: true })).toBe(formatJson(scrambled, { sortKeys: true }));
      expect(formatJson(value, { indent: 2, sortKeys: true })).toBe(
        formatJson(scrambled, { indent: 2, sortKeys: true }),
      );
    },
    { cases: CASES, seed: SEED + 1 },
  );
});

test("stripJsonc parses any JSON value after a whole-line comment", () => {
  forAll(
    "stripJsonc",
    (random) => jsonValue(random),
    (value) => {
      expect(stripJsonc(`// generated\n${JSON.stringify(value)}\n`)).toEqual(value);
    },
    { cases: CASES, seed: SEED + 2 },
  );
});

test("pathMatches matches a literal path, ignores case, and rejects a deeper path", () => {
  forAll(
    "pathMatches literal",
    (random) => randomPath(random),
    (path) => {
      expect(pathMatches(path, [path])).toBe(true);
      expect(pathMatches(path.toUpperCase(), [path])).toBe(true);
      expect(pathMatches(`${path}/extra`, [path])).toBe(false);
    },
    { cases: CASES, seed: SEED + 3 },
  );
});
