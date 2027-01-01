import { expect, test } from "bun:test";
import {
  chatOf,
  contextPct,
  countTurn,
  estimate,
  forgetChat,
  forgetInstructions,
} from "../compact.ts";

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

test("countTurn moves what is known from the old session to the new one", () => {
  countTurn("", "ct-a", { tokens: 10, instructions: "h1" });
  expect(chatOf("ct-a")).toEqual({ tokens: 10, instructions: "h1" });
  countTurn("ct-a", "ct-b", { tokens: 20 });
  expect(chatOf("ct-a")).toBeUndefined();
  expect(chatOf("ct-b")?.tokens).toBe(20);
});

test("countTurn forgets a session that ended without a new id", () => {
  countTurn("", "ct-c", { tokens: 5 });
  countTurn("ct-c", "", { tokens: 7 });
  expect(chatOf("ct-c")).toBeUndefined();
  expect(chatOf("")).toBeUndefined();
});

test("forgetting the instructions keeps the size; forgetting the chat keeps nothing", () => {
  countTurn("", "ct-d", { tokens: 5, request: 4, instructions: "h1" });
  forgetInstructions("ct-d");
  expect(chatOf("ct-d")).toEqual({ tokens: 5, request: 4, instructions: undefined });
  forgetChat("ct-d");
  forgetInstructions("ct-d");
  expect(chatOf("ct-d")).toBeUndefined();
});

test("only the 200 chats used last are kept", () => {
  const MAX_CHATS = 200;
  const ids = Array.from({ length: MAX_CHATS }, (_, i) => `ct-many-${i}`);
  for (const id of ids) {
    countTurn("", id, { tokens: 1 });
  }
  countTurn("ct-many-0", "ct-many-0", { tokens: 2 });
  countTurn("", "ct-newest", { tokens: 1 });
  expect(chatOf("ct-many-0")?.tokens).toBe(2);
  expect(chatOf("ct-many-1")).toBeUndefined();
  expect(chatOf("ct-newest")).toBeDefined();
});
