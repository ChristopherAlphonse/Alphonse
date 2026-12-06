import { expect, test } from "bun:test";
import { shquote } from "../lib/value.ts";
import { BLOCKED } from "./policy.ts";

test("shquote matches Python shlex.quote", () => {
  expect(shquote("")).toBe("''");
  expect(shquote("/a/b-c.d")).toBe("/a/b-c.d");
  expect(shquote("it's here")).toBe(`'it'"'"'s here'`);
});

test("the blocked list starts with the git write verbs and ends with the shells", () => {
  expect(BLOCKED[0]).toEqual(["git", "merge"]);
  expect(BLOCKED.at(-1)).toEqual(["zsh", "-c"]);
});
