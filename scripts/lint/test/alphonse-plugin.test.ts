import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const REPO = join(import.meta.dir, "..", "..", "..");
const OXLINT = join(REPO, "node_modules", ".bin", "oxlint");
const PLUGIN = join(REPO, "scripts", "lint", "alphonse-plugin.ts");
const RULE = "alphonse(no-boolean-argument)";
const LINT_TIMEOUT_MS = 30_000;

const dir = mkdtempSync(join(tmpdir(), "alphonse-plugin-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

writeFileSync(
  join(dir, ".oxlintrc.json"),
  JSON.stringify({ jsPlugins: [PLUGIN], rules: { "alphonse/no-boolean-argument": "error" } }),
);

function flaggedLines(source: string): number[] {
  const file = join(dir, "sample.ts");
  writeFileSync(file, source);
  const run = Bun.spawnSync([OXLINT, "-c", join(dir, ".oxlintrc.json"), "--format", "unix", file]);
  return run.stdout
    .toString()
    .split("\n")
    .filter((line) => line.includes(RULE))
    .map((line) => Number(line.split(":")[1]));
}

test(
  "a bare boolean argument is reported, in plain calls, method calls and constructors",
  () => {
    const source = [
      "flock(fd, path, true);",
      "lock.take(fd, false);",
      "new Gate(true);",
      "stop(true);",
    ].join("\n");
    expect(flaggedLines(source)).toEqual([1, 2, 3, 4]);
  },
  LINT_TIMEOUT_MS,
);

test(
  "named modes, options objects and named constants pass",
  () => {
    const source = [
      'flock(fd, path, "fail-if-busy");',
      "favicon(board, { dot: true });",
      "const CLOSE_ACTIVE_CONNECTIONS = true;",
      "server.stop(CLOSE_ACTIVE_CONNECTIONS);",
      "cmdRun(harness, isDryRun);",
    ].join("\n");
    expect(flaggedLines(source)).toEqual([]);
  },
  LINT_TIMEOUT_MS,
);

test(
  "callees whose boolean is a value, not a mode, pass",
  () => {
    const source = [
      "setOpen(true);",
      "useState(false);",
      "useRef(true);",
      "resolve(false);",
      "done(true);",
      'need(true, "x");',
      "expect(x).toBe(true);",
      'el.addEventListener("click", onClick, true);',
      "document.importNode(svg, true);",
    ].join("\n");
    expect(flaggedLines(source)).toEqual([]);
  },
  LINT_TIMEOUT_MS,
);
