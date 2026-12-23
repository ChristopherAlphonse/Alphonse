import { expect, test } from "bun:test";
import { worktreesLabel } from "@/board/worktrees/report.ts";

test("the worktrees button counts in the singular for one", () => {
  expect(worktreesLabel(1, 0)).toBe("1 worktree");
  expect(worktreesLabel(1, 1)).toBe("1 worktree, 1 needs a look");
});

test("the worktrees button counts in the plural for several", () => {
  expect(worktreesLabel(5, 0)).toBe("5 worktrees");
  expect(worktreesLabel(5, 2)).toBe("5 worktrees, 2 need a look");
});
