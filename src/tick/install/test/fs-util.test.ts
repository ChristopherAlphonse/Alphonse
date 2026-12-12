import { afterAll, beforeAll, expect, spyOn, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { out, readText, realLoose } from "../fs-util.ts";

let dir = "";
beforeAll(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "alphonse-fs-")));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

test("readText returns the file's text, and null when it cannot be read", () => {
  writeFileSync(join(dir, "a.txt"), "héllo\n");
  expect(readText(join(dir, "a.txt"))).toBe("héllo\n");
  expect(readText(join(dir, "missing.txt"))).toBeNull();
  expect(readText(dir)).toBeNull();
});

test("realLoose resolves symlinks in the part that exists and keeps the part that does not", () => {
  mkdirSync(join(dir, "real"));
  symlinkSync(join(dir, "real"), join(dir, "link"));
  expect(realLoose(join(dir, "link"))).toBe(join(dir, "real"));
  expect(realLoose(join(dir, "link", "new", "file.txt"))).toBe(
    join(dir, "real", "new", "file.txt"),
  );
});

test("realLoose leaves an existing plain path as it is", () => {
  expect(realLoose(dir)).toBe(dir);
});

test("out writes the line and a newline to stdout", () => {
  const write = spyOn(process.stdout, "write").mockImplementation(() => true);
  try {
    out("done");
    expect(write).toHaveBeenCalledWith("done\n");
  } finally {
    write.mockRestore();
  }
});
