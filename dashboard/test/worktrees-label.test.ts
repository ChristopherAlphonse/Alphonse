import { expect, test } from "bun:test";
import {
  parseReport,
  placeText,
  shortPath,
  shownFlags,
  worktreesLabel,
} from "@/board/worktrees/report.ts";

const ROOT = "/work/shop";

test("a worktree inside the repository shows its path from the repository root", () => {
  expect(shortPath(`${ROOT}/.worktrees/free-shipping`, ROOT)).toBe(".worktrees/free-shipping");
  expect(shortPath(ROOT, ROOT)).toBe("shop");
  expect(shortPath("/elsewhere/tree", ROOT)).toBe("/elsewhere/tree");
});

test("a job's place names the column only when it differs from the board", () => {
  expect(placeText({ board: "Feature", column: "Feature" })).toBe("Feature");
  expect(placeText({ board: "Feature", column: "Ship" })).toBe("Feature · Ship");
  expect(placeText(null)).toBe("");
});

test("dirty is left out of the flags because the Changes column already says it", () => {
  expect(shownFlags(["dirty", "idle 9d"])).toEqual(["idle 9d"]);
});

test("a row keeps the job id and its stage apart so the popover can name the board column", () => {
  const report = parseReport({
    base: "main",
    worktrees: [{ path: ROOT, job: { id: "tax-rounding", stage: "gate" } }],
  });
  expect(report?.rows[0]?.job).toEqual({ id: "tax-rounding", stage: "gate" });
});

test("the worktrees button counts in the singular for one", () => {
  expect(worktreesLabel(1, 0)).toBe("1 worktree");
  expect(worktreesLabel(1, 1)).toBe("1 worktree, 1 needs a look");
});

test("the worktrees button counts in the plural for several", () => {
  expect(worktreesLabel(5, 0)).toBe("5 worktrees");
  expect(worktreesLabel(5, 2)).toBe("5 worktrees, 2 need a look");
});
