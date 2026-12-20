import { expect, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { formatJson, readJson, writePrivate } from ".././json.ts";

const dir = mkdtempSync(join(tmpdir(), "json-test-"));

test("readJson returns {} for a missing or broken file, or one with comments", () => {
  expect(readJson(join(dir, "none.json"))).toEqual({});
  writeFileSync(join(dir, "bad.json"), "{nope");
  expect(readJson(join(dir, "bad.json"))).toEqual({});
  writeFileSync(join(dir, "c.jsonc"), '// c\n{"a": 1}');
  expect(readJson(join(dir, "c.jsonc"))).toEqual({});
});

const sample = {
  ts: "2026-12-05T10:00:00Z",
  detail: 'é"\\\n\t\u0001 😀 ok',
  list: [1, [], {}, "a", null, true],
  nested: { b: 2, a: { z: [1, 2] } },
};

test("formatJson compact output spaces its separators and escapes non-ASCII", () => {
  expect(formatJson(sample)).toBe(
    '{"ts": "2026-12-05T10:00:00Z", "detail": "\\u00e9\\"\\\\\\n\\t\\u0001 \\ud83d\\ude00 ok", "list": [1, [], {}, "a", null, true], "nested": {"b": 2, "a": {"z": [1, 2]}}}',
  );
});

test("formatJson with indent and sortKeys writes one sorted entry per line", () => {
  const expected = `{
  "detail": "\\u00e9\\"\\\\\\n\\t\\u0001 \\ud83d\\ude00 ok",
  "list": [
    1,
    [],
    {},
    "a",
    null,
    true
  ],
  "nested": {
    "a": {
      "z": [
        1,
        2
      ]
    },
    "b": 2
  },
  "ts": "2026-12-05T10:00:00Z"
}`;
  expect(formatJson(sample, { indent: 2, sortKeys: true })).toBe(expected);
});

test("formatJson refuses a value JSON cannot hold", () => {
  expect(() => formatJson({ f: () => 1 })).toThrow(TypeError);
});

test("writePrivate writes mode 600, replaces atomically and leaves no temp file", () => {
  const path = join(dir, "sub", "state.json");
  writePrivate(path, "one");
  writePrivate(path, "two");
  expect(readFileSync(path, "utf8")).toBe("two");
  expect(statSync(path).mode & 0o777).toBe(0o600);
  expect(readdirSync(join(dir, "sub"))).toEqual(["state.json"]);
});

test("formatJson escapes DEL and sorts keys by code point", () => {
  expect(formatJson("a\x7fb")).toBe('"a\\u007fb"');
  expect(formatJson({ "😀": 2, b: 1, "￿": 3 }, { sortKeys: true })).toBe(
    '{"b": 1, "\\uffff": 3, "\\ud83d\\ude00": 2}',
  );
});

test("formatJson refuses what JSON.stringify would drop or rewrite silently", () => {
  expect(() => formatJson(Number.NaN)).toThrow(RangeError);
  expect(() => formatJson({ n: Infinity })).toThrow(RangeError);
  expect(() => formatJson({ u: undefined })).toThrow(TypeError);
  expect(() => formatJson(new Date(0))).toThrow(TypeError);
  const loop: Record<string, unknown> = {};
  loop["self"] = loop;
  expect(() => formatJson(loop)).toThrow(RangeError);
});

test("writePrivate leaves no temp file when the rename fails", () => {
  const target = join(dir, "isdir");
  mkdirSync(target);
  expect(() => writePrivate(target, "x")).toThrow();
  expect(readdirSync(dir).filter((f) => f.endsWith(".tmp"))).toEqual([]);
});
