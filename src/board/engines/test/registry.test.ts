import { expect, test } from "bun:test";
import { EFFORTS, ENGINES, MODEL_NAME } from "../registry.ts";

test("MODEL_NAME accepts real model ids", () => {
  for (const name of ["opus", "claude-opus-5-5", "anthropic/claude:1.0", "p/m#high", "a@b"]) {
    expect(MODEL_NAME.test(name)).toBe(true);
  }
});

test("MODEL_NAME rejects anything that could be read as a flag or a shell fragment", () => {
  const bad = [
    "",
    "-rf",
    "--model",
    ".hidden",
    "a b",
    "a;b",
    "a$(x)",
    "a`b`",
    "a\nb",
    "a".repeat(101),
  ];
  for (const name of bad) {
    expect(MODEL_NAME.test(name)).toBe(false);
  }
});

test("each engine names its CLI, and effort levels run low to max", () => {
  expect(ENGINES).toEqual({ claude: "claude", opencode: "opencode", kiro: "kiro-cli" });
  expect(EFFORTS).toEqual(["low", "medium", "high", "xhigh", "max"]);
});
