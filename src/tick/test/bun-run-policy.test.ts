import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HARNESSES } from "../core/env.ts";
import { shellPolicy } from "../core/policy.ts";
import { SRC } from "./fixture.ts";

const GUARD = join(SRC, "..", "bin", "guard.ts");
const ALLOWED = [
  "bun run verify",
  "bun run knip",
  "bun run eval:build-diagnosis --out ../eval-runs/x --cli claude",
];
const REFUSED = [
  "bun run verify --watch",
  "bun run verify:other",
  "bun run knip --fix",
  "bun run evaluate",
  "bun run eval",
];

for (const harness of HARNESSES) {
  test(`${harness}: verify and knip run only as written, evals with any arguments`, () => {
    const dir = mkdtempSync(join(tmpdir(), "bun-run-policy-"));
    try {
      const rules = join(dir, "rules.json");
      writeFileSync(
        rules,
        JSON.stringify({ ...shellPolicy(harness), no_write: [], write_only: [] }),
      );
      const isAllowed = (command: string): boolean => {
        const event = JSON.stringify({ tool_name: "Bash", tool_input: { command }, cwd: dir });
        const run = Bun.spawnSync([process.execPath, GUARD, rules], { stdin: Buffer.from(event) });
        return run.exitCode === 0;
      };
      expect(ALLOWED.filter((command) => !isAllowed(command))).toEqual([]);
      expect(REFUSED.filter(isAllowed)).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
}
