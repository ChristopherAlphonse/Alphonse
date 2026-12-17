import { expect, test } from "bun:test";
import { applyKiroMemory } from "../kiro-memory.ts";

test("applying a mode sets memory.mode and turns reflection off", () => {
  const calls: string[] = [];
  applyKiroMemory("read_write", {
    run: (program, args) => {
      calls.push(`${program} ${args.join(" ")}`);
      return { code: 0, out: "" };
    },
  });
  expect(calls).toEqual([
    "kiro-cli settings memory.mode read_write",
    "kiro-cli settings memory.reflection false",
  ]);
});
