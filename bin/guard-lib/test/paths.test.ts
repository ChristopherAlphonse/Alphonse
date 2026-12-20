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

test("checkWrites checks the path of a kiro write", () => {
  expect(blockReason(() => checkWrites(rules, dir, { path: ".env" }))).toContain("writing");
  expect(blockReason(() => checkWrites(rules, dir, { path: "ok.txt" }))).toBeNull();
});

test("checkWrites blocks when it finds no target", () => {
  const why = "a write whose target file it cannot see";
  expect(blockReason(() => checkWrites(rules, dir, {}))).toContain(why);
  expect(blockReason(() => checkWrites(rules, dir, { path: 5 }))).toContain(why);
  expect(blockReason(() => checkWrites(rules, dir, { file_path: ".env" }))).toContain(why);
});
