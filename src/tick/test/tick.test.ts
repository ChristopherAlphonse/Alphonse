import { expect, test } from "bun:test";
import { shquote } from "../../lib/value.ts";
import { stageFiles } from ".././files/agents.ts";
import { BLOCKED } from "../core/policy.ts";

test("shquote leaves shell-safe text bare and single-quotes the rest", () => {
  expect(shquote("")).toBe("''");
  expect(shquote("/a/b-c.d")).toBe("/a/b-c.d");
  expect(shquote("it's here")).toBe(`'it'"'"'s here'`);
});

test("the blocked list starts with the git write verbs and ends with the shells", () => {
  expect(BLOCKED[0]).toEqual(["git", "merge"]);
  expect(BLOCKED.at(-1)).toEqual(["zsh", "-c"]);
});

test("kiro stage agents use claude-haiku-4.5 for the small tier (claude-haiku-5.5 gave InvalidModelError)", () => {
  const models = Object.values(stageFiles("kiro")).flatMap((text) => {
    try {
      return [JSON.parse(text).model];
    } catch {
      return [];
    }
  });
  expect(models).toContain("claude-haiku-4.5");
  expect(models).not.toContain("claude-haiku-5.5");
});
