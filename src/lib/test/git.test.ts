import { expect, test } from "bun:test";
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Refused } from ".././errors.ts";
import { git, gitFiles, gitOut } from ".././git.ts";

const repo = realpathSync(mkdtempSync(join(tmpdir(), "git-test-")));
git(["init", "-q"], repo);
writeFileSync(join(repo, "a b.txt"), "x");
writeFileSync(join(repo, "c.txt"), "y");

test("gitFiles splits a -z listing and keeps odd names whole", () => {
  expect(gitFiles(["ls-files", "-z", "--others"], repo).sort()).toEqual(["a b.txt", "c.txt"]);
});

test("a failed git call throws instead of reading as no files", () => {
  expect(() => gitOut(["rev-parse", "--verify", "nope"], repo)).toThrow(Refused);
  expect(() => gitFiles(["diff", "--name-only", "-z", "nope", "nope"], repo)).toThrow(
    /git diff failed/,
  );
});

test("the human key is not passed to git", () => {
  const out = git(["-c", "alias.k=!echo $ALPHONSE_HUMAN_KEY", "k"], repo, {
    ...process.env,
    ALPHONSE_HUMAN_KEY: "secret",
  });
  expect(out.stdout.trim()).toBe("");
});

test("a killed git throws instead of reading as an exit code", () => {
  expect(() => git(["-c", "alias.k=!kill -9 $PPID", "k"], repo)).toThrow(/was killed by SIGKILL/);
});
