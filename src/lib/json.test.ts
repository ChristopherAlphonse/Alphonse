import { expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pyDumps, readJson, stripJsonc, writePrivate } from "./json.ts";

const dir = mkdtempSync(join(tmpdir(), "json-test-"));

test("stripJsonc drops whole-line comments only", () => {
  expect(stripJsonc('// head\n{"a": 1,\n  // mid\n"b": 2}')).toEqual({ a: 1, b: 2 });
  expect(() => stripJsonc('{"a": 1} // trailing')).toThrow();
});

test("readJson returns {} for a missing or broken file", () => {
  expect(readJson(join(dir, "none.json"))).toEqual({});
  writeFileSync(join(dir, "bad.json"), "{nope");
  expect(readJson(join(dir, "bad.json"))).toEqual({});
  writeFileSync(join(dir, "c.jsonc"), '// c\n{"a": 1}');
  expect(readJson(join(dir, "c.jsonc"), true)).toEqual({ a: 1 });
  expect(readJson(join(dir, "c.jsonc"))).toEqual({});
});

const sample = {
  ts: "2026-12-05T10:00:00Z",
  detail: 'é"\\\n\t\u0001 😀 ok',
  list: [1, [], {}, "a", null, true],
  nested: { b: 2, a: { z: [1, 2] } },
};

test("pyDumps matches Python json.dumps, compact", () => {
  expect(pyDumps(sample)).toBe(
    '{"ts": "2026-12-05T10:00:00Z", "detail": "\\u00e9\\"\\\\\\n\\t\\u0001 \\ud83d\\ude00 ok", "list": [1, [], {}, "a", null, true], "nested": {"b": 2, "a": {"z": [1, 2]}}}',
  );
});

test("pyDumps matches Python json.dumps with indent and sort_keys", () => {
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
  expect(pyDumps(sample, { indent: 2, sortKeys: true })).toBe(expected);
});

test("pyDumps refuses a value JSON cannot hold", () => {
  expect(() => pyDumps({ f: () => 1 })).toThrow(TypeError);
});

test("writePrivate writes mode 600, replaces atomically and leaves no temp file", () => {
  const path = join(dir, "sub", "state.json");
  writePrivate(path, "one");
  writePrivate(path, "two");
  expect(readFileSync(path, "utf8")).toBe("two");
  expect(statSync(path).mode & 0o777).toBe(0o600);
  expect(readdirSync(join(dir, "sub"))).toEqual(["state.json"]);
});
