import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { checkWrite, checkWrites } from "../paths.ts";
import type { Rules } from "../rules.ts";
import { blockReason } from "./blocks.ts";

const dir = realpathSync(mkdtempSync(join(tmpdir(), "guard-paths-")));
const rules: Rules = {
  deny: [],
  ask: [],
  allow: [],
  no_write: ["**/.env", `${dir}/protected/**`],
  write_only: [],
};

beforeAll(() => {
  mkdirSync(join(dir, "protected"));
  mkdirSync(join(dir, "open"));
  symlinkSync(join(dir, "protected"), join(dir, "open", "link"));
});

afterAll(() => rmSync(dir, { recursive: true, force: true }));

const write = (path: string, r: Rules = rules) => blockReason(() => checkWrite(r, dir, path));

test("a path outside no_write passes", () => {
  expect(write("notes.txt")).toBeNull();
  expect(write(join(dir, "open", "a.txt"))).toBeNull();
});

test("a relative path is resolved against the working folder", () => {
  expect(write(".env")).toContain(`writing ${dir}/.env`);
  expect(write("protected/a/b.txt")).toContain("writing");
  expect(write("open/../protected/x")).toContain("writing");
});

test("a symlink into a protected folder is followed, even to a file that does not exist yet", () => {
  expect(write("open/link/new.txt")).toContain(`writing ${dir}/protected/new.txt`);
});

test("~ and ~/ expand to the home folder, ~user does not", () => {
  const home = homedir();
  const homeRules = { ...rules, no_write: [`${realpathSync(home)}/**`] };
  expect(write("~/x", homeRules)).toContain("writing");
  expect(write("~", { ...rules, no_write: [realpathSync(home)] })).toContain("writing");
  expect(write("~nobody/x", homeRules)).toBeNull();
});

test("write_only blocks anything outside its globs and allows inside", () => {
  const confined = { ...rules, write_only: [`${dir}/open/**`] };
  expect(write("open/a.txt", confined)).toBeNull();
  expect(write("other.txt", confined)).toContain("outside the places this agent may write");
});

test("no_write wins inside write_only", () => {
  const confined = { ...rules, write_only: [`${dir}/**`] };
  expect(write(".env", confined)).toContain(`writing ${dir}/.env`);
});

test("checkWrites reads every path key", () => {
  for (const key of ["path", "file_path", "filePath", "notebook_path"]) {
    expect(blockReason(() => checkWrites(rules, dir, { [key]: ".env" }))).toContain("writing");
    expect(blockReason(() => checkWrites(rules, dir, { [key]: "ok.txt" }))).toBeNull();
  }
});

test("checkWrites checks all paths, not only the first", () => {
  expect(
    blockReason(() => checkWrites(rules, dir, { path: "ok.txt", file_path: ".env" })),
  ).toContain("writing");
});

test("checkWrites blocks when it finds no target", () => {
  const why = "a write whose target file it cannot see";
  expect(blockReason(() => checkWrites(rules, dir, {}))).toContain(why);
  expect(blockReason(() => checkWrites(rules, dir, { path: 5 }))).toContain(why);
  expect(blockReason(() => checkWrites(rules, dir, { patchText: "no file lines" }))).toContain(why);
});

test("checkWrites reads Add, Update, Delete and Move to lines of a patch", () => {
  const patch = (line: string) => ({ patchText: `*** Begin Patch\n${line}\n*** End Patch` });
  for (const line of [
    `*** Add File: ${dir}/.env`,
    `*** Update File: ${dir}/.env`,
    `*** Delete File: ${dir}/.env`,
    `*** Update File: ${dir}/a.txt\n*** Move to: ${dir}/.env`,
  ]) {
    expect(blockReason(() => checkWrites(rules, dir, patch(line)))).toContain("writing");
  }
  expect(
    blockReason(() => checkWrites(rules, dir, patch(`*** Add File: ${dir}/ok.txt`))),
  ).toBeNull();
});

test("a patch line that is not at the start of a line is not a file", () => {
  expect(
    blockReason(() => checkWrites(rules, dir, { patchText: `x *** Add File: ${dir}/.env` })),
  ).toContain("cannot see");
});
