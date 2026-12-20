import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expectGolden } from "./golden.ts";

const dir = mkdtempSync(join(tmpdir(), "golden-test-"));

test("expectGolden compares normalized line endings", () => {
  const path = join(dir, "matches.golden.txt");
  writeFileSync(path, "one\r\ntwo\r\n", "utf8");
  expectGolden(path, "one\ntwo\n");
});

test("expectGolden fails on a changed output without overwriting it", () => {
  const path = join(dir, "changed.golden.txt");
  writeFileSync(path, "old\n", "utf8");
  expect(() => expectGolden(path, "new\n")).toThrow();
  expect(readFileSync(path, "utf8")).toBe("old\n");
});

test("expectGolden fails when the fixture is missing", () => {
  const path = join(dir, "missing.golden.txt");
  expect(() => expectGolden(path, "anything\n")).toThrow("golden file missing");
});

test("expectGolden writes only when an update is requested", () => {
  const path = join(dir, "updated.golden.txt");
  expectGolden(path, "fresh\r\n", { update: true });
  expect(readFileSync(path, "utf8")).toBe("fresh\n");
});
