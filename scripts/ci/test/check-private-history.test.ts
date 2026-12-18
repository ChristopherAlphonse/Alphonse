import { expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SCRIPT = join(import.meta.dir, "..", "..", "check-private-history");
const EXIT_CLEAN = 0;
const EXIT_BLOCKED = 1;
const EXIT_NO_LIST = 2;

const dir = mkdtempSync(join(tmpdir(), "private-history-"));
const listFile = join(dir, "names");
writeFileSync(listFile, "\\bacme\\b\n");

const run = (args: string[], env: Record<string, string> = {}) =>
  Bun.spawnSync([SCRIPT, ...args], {
    cwd: dir,
    env: { ...process.env, PRIVATE_NAMES_FILE: listFile, ...env },
  }).exitCode;

const message = (text: string) => {
  const file = join(dir, "msg");
  writeFileSync(file, text);
  return file;
};

test("a commit message naming a private name is blocked", () => {
  expect(run(["--message", message("chore: x\n\nthanks acme\n")])).toBe(EXIT_BLOCKED);
});

test("a clean commit message passes, and git comment lines are ignored", () => {
  expect(run(["--message", message("chore: x\n# acme\n")])).toBe(EXIT_CLEAN);
});

test("a work email in the git identity is blocked", () => {
  const env = { GIT_AUTHOR_NAME: "a", GIT_AUTHOR_EMAIL: "a@acme.com" };
  expect(run(["--ident"], env)).toBe(EXIT_BLOCKED);
});

test("a personal identity passes", () => {
  const env = {
    GIT_AUTHOR_NAME: "a",
    GIT_AUTHOR_EMAIL: "a@example.com",
    GIT_COMMITTER_NAME: "a",
    GIT_COMMITTER_EMAIL: "a@example.com",
  };
  expect(run(["--ident"], env)).toBe(EXIT_CLEAN);
});

test("a missing list is an error, not a pass", () => {
  expect(run(["--ident"], { PRIVATE_NAMES_FILE: join(dir, "absent") })).toBe(EXIT_NO_LIST);
});
