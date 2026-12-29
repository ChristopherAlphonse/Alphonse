import { expect, test } from "bun:test";
import { BOARD_DEFINITIONS } from "../board/boards.ts";
import type { Job } from "../store/types.ts";

const job: Job = {
  id: "cart",
  title: "Prove the cart total",
  stage: "prove",
  reviewers: [],
  stack: ["typescript-strict-style"],
  stageSkill: "",
  branch: null,
  worktree: null,
  note: "",
  report: {},
  reviews: {},
  files: [],
  needs: null,
  needsHuman: false,
};

const statusTexts = (board: string): string[] =>
  (BOARD_DEFINITIONS[board]?.statusBits(job) ?? []).flat().map((bit) => bit.text);

test("status chips leave the detected stack to the Skills section", () => {
  for (const board of Object.keys(BOARD_DEFINITIONS)) {
    expect(statusTexts(board)).not.toContain("typescript-strict-style");
  }
});

test("the button of a stalled job runs its stage again on every board", () => {
  for (const board of Object.values(BOARD_DEFINITIONS)) {
    expect(board.humanActionPath({ ...job, canRetry: true })).toBe("retry");
    expect(board.humanActionPath(job)).toBe("unblock");
  }
});

test("an acceptance job shows no branch line instead of repeating its title", () => {
  expect(BOARD_DEFINITIONS["prove"]?.place(job)).toBeNull();
});

test("the security board shows the audited commit, its counts and the assessment", () => {
  const audited: Job = {
    ...job,
    stage: "ready",
    review: { base: "", head: "0123456789abcdef", baseRef: "", headRef: "" },
    report: { FINDINGS: "3", BLOCKERS: "1", POTENTIAL: "2", ASSESSMENT: "NEEDS REMEDIATION" },
  };
  const board = BOARD_DEFINITIONS["security"];
  expect(board?.place(audited)).toBe("commit 0123456");
  expect(board?.statusBits(audited)).toEqual([
    [{ text: "3 findings" }, { text: "1 blockers", cls: "FAIL" }],
    [{ text: "needs remediation" }],
  ]);
});
