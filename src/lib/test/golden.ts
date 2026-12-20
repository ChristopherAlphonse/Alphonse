import { expect } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

const UPDATE_ENV = "UPDATE_GOLDEN";
const UPDATE_ENV_VALUE = "1";

const normalize = (text: string): string => text.replaceAll("\r\n", "\n");

/**
 * Compares an output against a reviewed golden fixture.
 *
 * Set `UPDATE_GOLDEN=1` and run the test to rewrite the fixture after reviewing the diff; a normal
 * test run never rewrites a fixture on a mismatch, and updates through the environment are refused
 * in CI. Pass `update` programmatically in helper tests.
 */
export function expectGolden(path: string, actual: string, { update = false } = {}): void {
  const wanted = normalize(actual);
  const envUpdate = process.env[UPDATE_ENV] === UPDATE_ENV_VALUE;
  if (envUpdate && process.env["CI"]) {
    throw new Error(`refusing to update golden ${path} in CI`);
  }
  if (update || envUpdate) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, wanted, "utf8");
    return;
  }
  if (!existsSync(path)) {
    throw new Error(
      `golden file missing: ${path} (run with ${UPDATE_ENV}=${UPDATE_ENV_VALUE} and review the result)`,
    );
  }
  expect(normalize(readFileSync(path, "utf8"))).toBe(wanted);
}
