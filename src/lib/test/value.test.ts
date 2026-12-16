import { expect, test } from "bun:test";
import { same } from "../value.ts";

test("same reports a missing value as different instead of throwing", () => {
  expect(same(undefined, { mode: "subagent" })).toBe(false);
  expect(same({ mode: "subagent" }, undefined)).toBe(false);
  expect(same(undefined, undefined)).toBe(true);
});

test("same ignores key order", () => {
  expect(same({ a: 1, b: [2] }, { b: [2], a: 1 })).toBe(true);
});
