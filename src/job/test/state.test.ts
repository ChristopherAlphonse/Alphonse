import { expect, test } from "bun:test";
import { detectStack, pathMatches, stackMap, suffix } from ".././state.ts";

test("pathMatches follows Python fnmatch, where * crosses slashes", () => {
  expect(pathMatches("src/a/b.test.ts", ["**/*.test.*"])).toBe(true);
  expect(pathMatches("tests/x.py", ["tests/**"])).toBe(true);
  expect(pathMatches("README.md", ["**/*.test.*", "tests/**"])).toBe(false);
  expect(pathMatches("SRC/A.TS", ["src/*.ts"])).toBe(true);
});

test("suffix matches Path.suffix", () => {
  expect(suffix("a/b.tar.gz")).toBe(".gz");
  expect(suffix(".env")).toBe("");
  expect(suffix("x.")).toBe("");
});

test("stack detection picks skills from suffixes and names", () => {
  expect(detectStack(["a.ts", "b.py"])).toEqual(["typescript-strict-style", "python"]);
  expect(detectStack(["proxy.ts"])).toContain("nextjs-proxy-csp-hardening");
  expect(stackMap(["a.ts", "b.ts", "c.py"], new Set())).toBe(
    "*.py -> python; *.ts -> typescript-strict-style",
  );
});
