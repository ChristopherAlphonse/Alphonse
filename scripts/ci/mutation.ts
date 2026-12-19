#!/usr/bin/env bun
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { applyMutant, type Mutant } from "../../src/lib/test/mutation.ts";

const REPO_ROOT = join(import.meta.dir, "..", "..");
const EXIT_OK = 0;
const EXIT_FAILURE = 1;

const MUTANTS: readonly Mutant[] = [
  {
    id: "json-sort-keys",
    file: "src/lib/json.ts",
    find: "        entries.sort(compareKeys);",
    replace: "        void compareKeys;",
    test: "src/lib/test/property.test.ts",
  },
  {
    id: "state-path-case",
    file: "src/job/state.ts",
    find: "  const lowerFile = file.toLowerCase();",
    replace: "  const lowerFile = file;",
    test: "src/lib/test/property.test.ts",
  },
  {
    id: "state-path-prefix",
    file: "src/job/state.ts",
    find: '  return new RegExp(`^(?:${re})$`, "s").test(name);',
    replace: '  return new RegExp(`^(?:${re})`, "s").test(name);',
    test: "src/lib/test/property.test.ts",
  },
  {
    id: "oracle-deleted-weakened",
    file: "src/job/logic/oracle.ts",
    find: "    const isOwnRemoval = isRemovedLine(line) && !deleted.includes(current);",
    replace: "    const isOwnRemoval = isRemovedLine(line);",
    test: "src/job/logic/test/oracle.test.ts",
  },
  {
    id: "oracle-weakened",
    file: "src/job/logic/oracle.ts",
    find: "      weakened.add(current);",
    replace: "      void current;",
    test: "src/job/logic/test/oracle.test.ts",
  },
  {
    id: "oracle-skipped",
    file: "src/job/logic/oracle.ts",
    find: "      skipped.add(current);",
    replace: "      void current;",
    test: "src/job/logic/test/oracle.test.ts",
  },
  {
    id: "config-timeout",
    file: "src/lib/config.ts",
    find: "export const CHECKS_TIMEOUT_MINUTES = 30;",
    replace: "export const CHECKS_TIMEOUT_MINUTES = 29;",
    test: "src/lib/test/config.test.ts",
  },
  {
    id: "config-protected-extra",
    file: "src/lib/config.ts",
    find: "    ...extra.filter((path) => !PROTECTED_FLOOR.includes(path)),",
    replace: "    ...extra,",
    test: "src/lib/test/config.test.ts",
  },
  {
    id: "config-reserved",
    file: "src/lib/config.ts",
    find: "        !RESERVED_CHECKS.has(name) &&",
    replace: '        !RESERVED_CHECKS.has("") &&',
    test: "src/lib/test/config.test.ts",
  },
];

interface TestRun {
  exitCode: number;
  output: string;
}

function runTests(testFile: string): TestRun {
  const run = Bun.spawnSync([process.execPath, "test", testFile], {
    cwd: REPO_ROOT,
    stdout: "pipe",
    stderr: "pipe",
  });
  if (run.exitCode === null) {
    throw new Error(`bun test ${testFile} ended without an exit code`);
  }
  return {
    exitCode: run.exitCode,
    output: `${run.stdout.toString()}${run.stderr.toString()}`,
  };
}

function main(): number {
  const testFiles = [...new Set(MUTANTS.map((mutant) => mutant.test))];
  for (const testFile of testFiles) {
    const run = runTests(testFile);
    if (run.exitCode !== EXIT_OK) {
      console.error(`baseline failed for ${testFile}:\n${run.output.trim()}`);
      return EXIT_FAILURE;
    }
  }
  const survivors: string[] = [];
  let killed = 0;
  for (const mutant of MUTANTS) {
    const target = join(REPO_ROOT, mutant.file);
    const original = readFileSync(target, "utf8");
    const mutated = applyMutant(original, mutant);
    try {
      writeFileSync(target, mutated, "utf8");
      const failed = runTests(mutant.test).exitCode !== EXIT_OK;
      if (failed) {
        killed++;
        console.log(`killed ${mutant.id}`);
      } else {
        survivors.push(mutant.id);
        console.log(`SURVIVED ${mutant.id}`);
      }
    } finally {
      writeFileSync(target, original, "utf8");
    }
  }
  console.log(`${killed}/${MUTANTS.length} mutants killed`);
  if (survivors.length) {
    console.error(`surviving mutants: ${survivors.join(", ")}`);
    return EXIT_FAILURE;
  }
  return EXIT_OK;
}

process.exitCode = main();
