import { expect, test } from "bun:test";
import { anyMatch, pathGlob, shellGlob } from "../glob.ts";

test("shellGlob: a star matches anything, including spaces and newlines", () => {
  expect(shellGlob("ls*").test("ls -la /tmp")).toBe(true);
  expect(shellGlob("echo*").test("echo a\nb")).toBe(true);
  expect(shellGlob("ls*").test("cat ls")).toBe(false);
});

test("shellGlob: the whole text must match", () => {
  expect(shellGlob("ls").test("ls -la")).toBe(false);
  expect(shellGlob("ls").test("ls")).toBe(true);
});

test("shellGlob: a trailing ` *` also covers the bare command", () => {
  const glob = shellGlob("git push *");
  expect(glob.test("git push")).toBe(true);
  expect(glob.test("git push origin main")).toBe(true);
  expect(glob.test("git pushx")).toBe(false);
});

test("shellGlob: star-slash stands for one word ending in a slash", () => {
  const glob = shellGlob("*/bin/job *");
  expect(glob.test("/repo/bin/job status")).toBe(true);
  expect(glob.test("./bin/job")).toBe(true);
  expect(glob.test("rm -rf x /bin/job")).toBe(false);
});

test("shellGlob: regex characters in a pattern are literal", () => {
  const glob = shellGlob("a.b (c)|d");
  expect(glob.test("a.b (c)|d")).toBe(true);
  expect(glob.test("axb (c)|d")).toBe(false);
});

test("shellGlob: the same pattern gives the same compiled regex", () => {
  expect(shellGlob("ls*")).toBe(shellGlob("ls*"));
});

test("pathGlob: one star stays inside a path part", () => {
  const glob = pathGlob("/a/*.ts");
  expect(glob.test("/a/x.ts")).toBe(true);
  expect(glob.test("/a/b/x.ts")).toBe(false);
});

test("pathGlob: double star crosses slashes", () => {
  expect(pathGlob("/a/**").test("/a/b/c/d")).toBe(true);
  expect(pathGlob("/a/**").test("/b/c")).toBe(false);
});

test("pathGlob: `**/` matches zero or more directories", () => {
  const glob = pathGlob("**/.env");
  expect(glob.test(".env")).toBe(true);
  expect(glob.test("/home/me/proj/.env")).toBe(true);
  expect(glob.test("/home/me/proj/x.env")).toBe(false);
  expect(glob.test("/home/me/proj/.env.local")).toBe(false);
});

test("pathGlob: a dot is literal", () => {
  expect(pathGlob("**/.env").test("/x/Xenv")).toBe(false);
});

test("anyMatch: true when at least one pattern matches, false for an empty list", () => {
  expect(anyMatch(["a*", "b*"], "bee", shellGlob)).toBe(true);
  expect(anyMatch(["a*", "b*"], "cat", shellGlob)).toBe(false);
  expect(anyMatch([], "anything", shellGlob)).toBe(false);
});
