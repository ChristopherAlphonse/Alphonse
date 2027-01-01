import { expect, test } from "bun:test";
import { join } from "node:path";
import { SKILL_DIR } from "../../state.ts";
import { askPrompt } from "../board.ts";

const DOC = { doc: "technical-handoff" };
const DOC_FILE = join(SKILL_DIR, "docs", "technical-handoff.md");

test("with a docs page open, the chat prompt names that file and says to answer from it", () => {
  const { whole, turn } = askPrompt("", DOC);
  for (const text of [whole, turn]) {
    expect(text).toContain(DOC_FILE);
    expect(text).toContain("read it first, answer from it");
  }
});

test("with no docs page open, the chat prompt says nothing about docs", () => {
  const { whole, turn } = askPrompt("j-1");
  expect(whole + turn).not.toContain("Docs page");
});

test("the fixed part is the same for every job and docs page, which the turn part names", () => {
  const first = askPrompt("ACME-1", DOC);
  const second = askPrompt("ACME-2");
  expect(first.fixed).toBe(second.fixed);
  expect(first.turn).toContain("looking at job ACME-1.");
  expect(second.turn).toContain("looking at job ACME-2.");
});

test("the fixed part is the whole text without the job and docs page", () => {
  const { whole, fixed, turn } = askPrompt("ACME-1", DOC);
  const looking = turn.slice(0, turn.indexOf("Act mode is"));
  expect(whole.replace(looking, "")).toBe(fixed);
});

test("the fixed part differs by board and by Act mode", () => {
  const texts = [{}, { act: true }, { board: "review" }, { board: "review", act: true }].map(
    (context) => askPrompt("ACME-1", context).fixed,
  );
  expect(new Set(texts).size).toBe(texts.length);
});

test("the turn part is short, and repeats that a review is read-only", () => {
  const MAX_TURN_CHARS = 400;
  const { turn } = askPrompt("ACME-1", { board: "review", act: true });
  expect(turn).toContain("never edit, create, or delete code");
  expect(turn).toContain("Act mode is on.");
  expect(turn.length).toBeLessThan(MAX_TURN_CHARS);
});
