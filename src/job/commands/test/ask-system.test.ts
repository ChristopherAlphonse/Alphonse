import { expect, test } from "bun:test";
import { join } from "node:path";
import { SKILL_DIR } from "../../state.ts";
import { askSystem } from "../board.ts";

test("with a docs page open, the chat prompt names that file and says to answer from it", () => {
  const prompt = askSystem("", "build", false, "technical-handoff");
  expect(prompt).toContain(join(SKILL_DIR, "docs", "technical-handoff.md"));
  expect(prompt).toContain("read it first, answer from it");
});

test("with no docs page open, the chat prompt says nothing about docs", () => {
  expect(askSystem("j-1", "build", false)).not.toContain("Docs page");
});
