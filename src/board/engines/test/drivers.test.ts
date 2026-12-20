import { expect, test } from "bun:test";
import { kiroArgs } from "../kiro.ts";
import { MAX_QUESTION_CHARS, tail, type Turn } from "../types.ts";

const turn: Turn = {
  exe: "/bin/agent",
  system: "SYS",
  question: "what next?",
  session: "",
  model: "",
  effort: "",
};
const after = (list: string[], flag: string): string | undefined =>
  list.includes(flag) ? list[list.indexOf(flag) + 1] : undefined;

test("an error message keeps only the last 500 characters", () => {
  expect(tail(`${"a".repeat(600)}END`)).toHaveLength(500);
  expect(tail(`${"a".repeat(600)}END`).endsWith("END")).toBe(true);
});

test("kiro runs non-interactive so its trust list applies", () => {
  const args = kiroArgs(turn);
  expect(args[0]).toBe("/bin/agent");
  expect(args).toContain("--no-interactive");
  expect(args).toContain("--trust-tools=execute_bash,fs_read");
});

test("kiro puts system and question in one prompt argument and trusts only two tools", () => {
  const args = kiroArgs({ ...turn, session: "k1", model: "m", effort: "low" });
  expect(args.at(-1)).toBe("SYS\n\nUser: what next?");
  expect(args).toContain("--trust-tools=execute_bash,fs_read");
  expect(after(args, "--resume-id")).toBe("k1");
  expect(after(args, "--model")).toBe("m");
  expect(after(args, "--effort")).toBe("low");
});

test("kiro adds model, effort and resume only when given", () => {
  const bare = kiroArgs(turn);
  for (const flag of ["--model", "--effort", "--resume-id"]) {
    expect(bare).not.toContain(flag);
  }
});

test("kiro cuts the question to the limit", () => {
  const args = kiroArgs({ ...turn, question: "q".repeat(MAX_QUESTION_CHARS + 50) });
  expect(args.at(-1)).toBe(`SYS\n\nUser: ${"q".repeat(MAX_QUESTION_CHARS)}`);
});
