import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cleanCommitMessage, hookDepsMissing } from "./commit-prep.ts";

test("a leading STATUS line and blank lines are dropped from the message", () => {
  expect(cleanCommitMessage("STATUS: READY\n\nfeat(job): x\n\nbody\n")).toBe("feat(job): x\n\nbody\n");
});

test("a plain message is left as it is", () => {
  expect(cleanCommitMessage("fix: y\n")).toBe("fix: y\n");
});

test("a STATUS line inside the body is kept", () => {
  expect(cleanCommitMessage("fix: y\n\nSTATUS: READY\n")).toBe("fix: y\n\nSTATUS: READY\n");
});

test("a message that was only a STATUS line comes out empty", () => {
  expect(cleanCommitMessage("STATUS: READY").trim()).toBe("");
});

function worktree(files: string[]): string {
  const dir = mkdtempSync(join(tmpdir(), "commit-prep-"));
  for (const f of files) {
    mkdirSync(join(dir, f, ".."), { recursive: true });
    writeFileSync(join(dir, f), "");
  }
  return dir;
}

test("deps are missing when the hook and lockfile exist but commitlint does not", () => {
  expect(hookDepsMissing(worktree([".githooks/commit-msg", "package-lock.json"]))).toBe(true);
});

test("deps are not missing without the hook, without a lockfile, or with commitlint present", () => {
  expect(hookDepsMissing(worktree(["package-lock.json"]))).toBe(false);
  expect(hookDepsMissing(worktree([".githooks/commit-msg"]))).toBe(false);
  expect(
    hookDepsMissing(
      worktree([".githooks/commit-msg", "package-lock.json", "node_modules/.bin/commitlint"]),
    ),
  ).toBe(false);
});
