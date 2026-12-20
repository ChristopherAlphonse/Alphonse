import { expect, test } from "bun:test";
import { join } from "node:path";
import { BLOCKED } from "../../src/tick/core/policy.ts";

const tick = join(import.meta.dir, "..", "tick.ts");
const run = (...args: string[]) => {
  const result = Bun.spawnSync(["bun", tick, ...args]);
  return { code: result.exitCode, out: result.stdout.toString(), err: result.stderr.toString() };
};

test("`list` prints every blocked command, one per line, and exits 0", () => {
  const { code, out } = run("list");
  expect(code).toBe(0);
  expect(out.trimEnd().split("\n")).toEqual(BLOCKED.map((entry) => entry.join(" ")));
});

test("no arguments or an unknown command prints the usage and exits 2", () => {
  for (const args of [[], ["bogus"], ["list", "extra"], ["alias", "extra"], ["stop", "extra"]]) {
    const { code, err } = run(...args);
    expect(code).toBe(2);
    expect(err).toContain("refused: usage: tick <harness>");
  }
});

test("install, check and print take at most one harness", () => {
  for (const verb of ["install", "check", "print"]) {
    const { code, err } = run(verb, "a", "b", "c");
    expect(code).toBe(2);
    expect(err).toContain("usage: tick");
  }
});

test("an unknown harness is refused before anything is read or written", () => {
  for (const args of [
    ["install", "nope"],
    ["check", "nope"],
    ["print", "nope"],
    ["loop", "nope"],
  ]) {
    const { code, err } = run(...args);
    expect(code).toBe(2);
    expect(err).toContain("unknown harness 'nope'");
  }
});

test("claude and opencode are refused as unknown harnesses", () => {
  for (const removed of ["claude", "opencode"]) {
    for (const args of [["print", removed], ["install", removed], [removed]]) {
      const { code, err } = run(...args);
      expect(code).toBe(2);
      expect(err).toContain("refused: ");
    }
    expect(run("print", removed).err).toContain(
      `unknown harness '${removed}', expected one of kiro`,
    );
  }
});

test("loop refuses a bad seconds value or a repeated flag", () => {
  for (const args of [
    ["loop", "0"],
    ["loop", "1", "2"],
    ["loop", "--once", "--once"],
    ["loop", "kiro", "0"],
    ["loop", "-5"],
  ]) {
    const { code, err } = run(...args);
    expect(code).toBe(2);
    expect(err).toContain("refused: ");
  }
});

test("a harness with an unknown flag is refused", () => {
  const { code, err } = run("kiro", "--wet-run");
  expect(code).toBe(2);
  expect(err).toContain("usage: tick");
});
