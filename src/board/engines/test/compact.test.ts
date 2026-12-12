import { expect, test } from "bun:test";
import { contextPct, countTurn, estimate, tokensOf } from "../compact.ts";

test("estimate counts four characters to a token, rounding up", () => {
  expect(estimate("")).toBe(0);
  expect(estimate("abcd")).toBe(1);
  expect(estimate("abcde")).toBe(2);
});

test("contextPct is the rounded share of the window", () => {
  expect(contextPct(100_000, 200_000)).toBe(50);
  expect(contextPct(1, 200_000)).toBe(0);
  expect(contextPct(199_999, 200_000)).toBe(100);
  expect(contextPct(300_000, 200_000)).toBe(150);
});

test("countTurn moves the token count from the old session to the new one", () => {
  countTurn("", "ct-a", 10);
  expect(tokensOf("ct-a")).toBe(10);
  countTurn("ct-a", "ct-b", 20);
  expect(tokensOf("ct-a")).toBeUndefined();
  expect(tokensOf("ct-b")).toBe(20);
});

test("countTurn forgets a session that ended without a new id", () => {
  countTurn("", "ct-c", 5);
  countTurn("ct-c", "", 7);
  expect(tokensOf("ct-c")).toBeUndefined();
  expect(tokensOf("")).toBeUndefined();
});
