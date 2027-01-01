import { expect } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { asHuman, job, jobDir, makeRoot, removeRoot } from "../../../job/commands/test/fixture.ts";
import { writeConfig } from "../../test/fixture.ts";

const JOB_BIN = join(import.meta.dir, "..", "..", "..", "..", "bin", "job.ts");
export const ID = "d-1";

const roots: string[] = [];

export function removeProjects(): void {
  for (const root of roots.splice(0)) {
    removeRoot(root);
  }
}

const shellVersion = (): string =>
  Bun.spawnSync(["sh", "--version"]).stdout.toString().trim() || "sh (no version)";

/** A shell command with which the fake agent runs `job <args>` on its own project. */
export const jobCall = (args: string): string => `"${process.execPath}" "${JOB_BIN}" ${args}`;

/** A project with one job approved into build, whose agent is the given shell script. */
export function projectAtBuild(
  script: string,
  harness = "claude",
  config: Record<string, unknown> = {},
): string {
  const root = makeRoot();
  roots.push(root);
  const recorded = [
    `echo ran >> "${join(root, "passes.txt")}"`,
    `printf %s "$0" > "${root}/brief-$(($(wc -l < "${join(root, "passes.txt")}"))).txt"`,
    script,
  ].join("; ");
  writeConfig(root, { harness, stage_command: ["sh", "-c", recorded, "{prompt}"], ...config });
  writeFileSync(
    join(root, ".planning", "alphonse", "probe.json"),
    JSON.stringify({ [harness]: shellVersion() }),
  );
  expect(job(root, ["create", ID, "Drive it", "--quick"]).code).toBe(0);
  writeFileSync(join(jobDir(root, ID), "spec.md"), "STATUS: READY\n\nDone means: it works.\n");
  writeFileSync(join(jobDir(root, ID), "tasks.md"), "- [ ] 1.0 Build it\n");
  const approved = asHuman(root, `cmdApprove("${ID}", "spec");`);
  expect(approved.err + approved.out).toContain("spec -> build");
  return root;
}

export const agentPasses = (root: string): number =>
  existsSync(join(root, "passes.txt"))
    ? readFileSync(join(root, "passes.txt"), "utf8").trim().split("\n").length
    : 0;

/** The prompt the fake agent got on its `pass`th run, counted from 1. */
export const briefOf = (root: string, pass: number): string =>
  readFileSync(join(root, `brief-${pass}.txt`), "utf8");
