import { expect, test } from "bun:test";
import { join } from "node:path";

const HOOK = join(import.meta.dir, "..", "..", ".githooks", "pre-push");

const push = (...remoteRefs: string[]) => {
  const lines = remoteRefs.map((ref) => `refs/heads/work aaa ${ref} bbb\n`).join("");
  const ran = Bun.spawnSync(["sh", HOOK, "origin", "url"], { stdin: Buffer.from(lines) });
  return { code: ran.exitCode, err: ran.stderr.toString() };
};

test("a direct push to main or master is refused, even beside another branch", () => {
  expect(push("refs/heads/main").err).toContain("main changes only through a pull request");
  expect(push("refs/heads/main").code).toBe(1);
  expect(push("refs/heads/work", "refs/heads/master").code).toBe(1);
});

test("a feature branch, even one with main in its name, is pushed", () => {
  expect(push("refs/heads/work", "refs/heads/fix/main")).toEqual({ code: 0, err: "" });
  expect(push()).toEqual({ code: 0, err: "" });
});
