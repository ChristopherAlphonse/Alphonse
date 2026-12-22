import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const REPO = join(import.meta.dir, "..", "..", "..");
const OXLINT = join(REPO, "node_modules", ".bin", "oxlint");
const PLUGIN = join(REPO, "scripts", "lint", "alphonse-plugin.ts");
const BOOLEAN_RULE = "alphonse(no-boolean-argument)";
const COMMENT_RULE = "alphonse(no-low-value-comments)";
const LINT_TIMEOUT_MS = 30_000;

const dir = mkdtempSync(join(tmpdir(), "alphonse-plugin-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

writeFileSync(
  join(dir, ".oxlintrc.json"),
  JSON.stringify({
    jsPlugins: [PLUGIN],
    rules: {
      "alphonse/no-boolean-argument": "error",
      "alphonse/no-low-value-comments": "error",
    },
  }),
);

function flaggedLines(source: string, rule = BOOLEAN_RULE): number[] {
  const file = join(dir, "sample.ts");
  writeFileSync(file, source);
  const run = Bun.spawnSync([OXLINT, "-c", join(dir, ".oxlintrc.json"), "--format", "unix", file]);
  return run.stdout
    .toString()
    .split("\n")
    .filter((line) => line.includes(rule))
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

const commentLines = (source: string[]): number[] => flaggedLines(source.join("\n"), COMMENT_RULE);

test(
  "dividers, step labels, unlinked TODOs, bare PR numbers and commented-out code are reported",
  () => {
    const source = [
      "// ---------- helpers ----------",
      "export const a1 = 1;",
      "",
      "// TODO make this faster",
      "export const a2 = 2;",
      "",
      "// fixed in #1234",
      "export const a3 = 3;",
      "",
      "// const old = compute();",
      "export const a4 = 4;",
      "",
      "// arrange",
      "export const a5 = 5;",
    ];
    expect(commentLines(source)).toEqual([1, 4, 7, 10, 13]);
  },
  LINT_TIMEOUT_MS,
);

test(
  "a comment that repeats the next name, JSDoc types and empty tags are reported",
  () => {
    const source = [
      "// user name",
      'export const userName = "x";',
      "",
      "/** @param {string} id */",
      "export function load(id: string): string { return id; }",
      "",
      "/**",
      " * Loads the row.",
      " * @returns",
      " */",
      "export function row(): number { return 0; }",
    ];
    expect(commentLines(source)).toEqual([1, 4, 7]);
  },
  LINT_TIMEOUT_MS,
);

test(
  "a // comment over four lines is reported; long TSDoc, directives and linked TODOs pass",
  () => {
    const source = [
      "// one",
      "// two",
      "// three",
      "// four",
      "// five",
      "export const b1 = 1;",
      "",
      "/**",
      " * Waits for the lock.",
      " *",
      " * Blocks until the holder exits; a stale lock older than the timeout is broken.",
      " * Throws when the timeout passes.",
      " * @example wait(path)",
      " */",
      "export function wait(path: string): string { return path; }",
      "",
      "// oxlint-disable-next-line no-magic-numbers -- the table names the numbers",
      "export const b2 = [2, 3];",
      "",
      "// TODO https://github.com/example/repo/issues/9 drop once the API is stable",
      "export const b3 = 3;",
      "",
      "// git refuses a worktree path that already exists, so remove it first",
      "export const b4 = 4;",
    ];
    expect(commentLines(source)).toEqual([1]);
  },
  LINT_TIMEOUT_MS,
);
