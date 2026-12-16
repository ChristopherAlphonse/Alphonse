import { expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  checkCommands,
  DEFAULT_CONCURRENCY,
  DEFAULT_MAX_ROUNDS,
  loadConfig,
  PROTECTED_FLOOR,
} from ".././config.ts";
import { Refused } from ".././errors.ts";

function state(cfg?: unknown): string {
  const dir = mkdtempSync(join(tmpdir(), "config-test-"));
  if (cfg !== undefined) {
    writeFileSync(join(dir, "config.json"), JSON.stringify(cfg));
  }
  return dir;
}

test("defaults apply when there is no config.json", () => {
  const cfg = loadConfig(state());
  expect(cfg).toMatchObject({
    concurrency: DEFAULT_CONCURRENCY,
    max_rounds: DEFAULT_MAX_ROUNDS,
    checks: "",
    checks_timeout: 1800,
    test_paths: [],
  });
  expect(cfg.protected_paths).toEqual(PROTECTED_FLOOR);
});

test("protected paths keep the floor first and add each extra once", () => {
  const cfg = loadConfig(state({ protected_paths: ["x/**", ".env", "x/**"] }));
  expect(cfg.protected_paths.slice(0, PROTECTED_FLOOR.length)).toEqual(
    PROTECTED_FLOOR,
  );
  expect(cfg.protected_paths.slice(PROTECTED_FLOOR.length)).toEqual([
    "x/**",
    "x/**",
  ]);
});

test("bad path lists are refused", () => {
  expect(() => loadConfig(state({ protected_paths: "x" }))).toThrow(
    "protected_paths must be a list of strings",
  );
  expect(() => loadConfig(state({ test_paths: [""] }))).toThrow(
    "test_paths must be a list of path patterns",
  );
  expect(() => loadConfig(state({ source_paths: [1] }))).toThrow(
    "source_paths must be a list of path patterns",
  );
});

test("checkCommands: a string is the test check, a map keeps its names", () => {
  expect(checkCommands({ checks: " npm test " })).toEqual({ test: "npm test" });
  expect(checkCommands({ checks: "  " })).toEqual({});
  expect(checkCommands({ checks: { test: "a", "lint-2": " b " } })).toEqual({
    test: "a",
    "lint-2": "b",
  });
});

test("checkCommands refuses reserved, malformed and empty entries", () => {
  for (const checks of [
    { gate: "x" },
    { Test: "x" },
    { a: "" },
    { a: 1 },
    { ["x".repeat(25)]: "x" },
    ["x"],
    5,
  ]) {
    expect(() => checkCommands(JSON.parse(JSON.stringify({ checks })))).toThrow(
      Refused,
    );
  }
  expect(() => checkCommands({ checks: { gate: "x" } })).toThrow(
    /not coverage, gate, protected/,
  );
});

test("a config.json that is broken or not an object is refused, not crashed on", () => {
  const dir = state();
  writeFileSync(join(dir, "config.json"), "{nope");
  expect(() => loadConfig(dir)).toThrow(Refused);
  writeFileSync(join(dir, "config.json"), "[1]");
  expect(() => loadConfig(dir)).toThrow("must hold a JSON object");
});
