import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { commitTitle, hookDepsMissing, titleIn } from "../repo/commit-prep.ts";

test("the commit message is the Title line of pr-body.md", () => {
  const dir = mkdtempSync(join(tmpdir(), "alphonse-title-"));
  const body = join(dir, "pr-body.md");
  expect(commitTitle(body)).toBe("");
  writeFileSync(body, "STATUS: READY\n\nTitle: feat(job): x \n\n## Summary\n\nTitle: not this\n");
  expect(commitTitle(body)).toBe("feat(job): x");
  writeFileSync(body, "STATUS: READY\n\nTitle:\n");
  expect(commitTitle(body)).toBe("");
});

function worktree(files: string[]): string {
  const dir = mkdtempSync(join(tmpdir(), "commit-prep-"));
  for (const f of files) {
    mkdirSync(join(dir, f, ".."), { recursive: true });
    writeFileSync(join(dir, f), "");
  }
  return dir;
}

test("backticks around the whole title are dropped, and backticks inside it are kept", () => {
  expect(titleIn("Title: `feat: add a limit`\n")).toBe("feat: add a limit");
  expect(titleIn("Title: `fetch` and `retry`\n")).toBe("`fetch` and `retry`");
  expect(titleIn("Title: fix: keep `limit`\n")).toBe("fix: keep `limit`");
  expect(titleIn("Title: ``\n")).toBe("``");
});

test("deps are missing when the hook and lockfile exist but commitlint does not", () => {
  expect(hookDepsMissing(worktree([".githooks/commit-msg", "bun.lock"]))).toBe(true);
});

test("deps are not missing without the hook, without a lockfile, or with commitlint present", () => {
  expect(hookDepsMissing(worktree(["bun.lock"]))).toBe(false);
  expect(hookDepsMissing(worktree([".githooks/commit-msg"]))).toBe(false);
  expect(
    hookDepsMissing(worktree([".githooks/commit-msg", "bun.lock", "node_modules/.bin/commitlint"])),
  ).toBe(false);
});
