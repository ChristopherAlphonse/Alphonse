import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { need } from "../../lib/errors.ts";
import { makeWorktree } from "../repo/repo.ts";
import { CHECKS_FILE, type Job, SPEC_FILE, fileSha, kv, repoOf, sectionItems } from "../state.ts";
import { sourceAndTests } from "./changes.ts";

export type Justify = (job: Job, dir: string, roundDir: string, to: string) => string;

export const bumpRound = (job: Job): string => {
  job.round += 1;
  return job.round > job.round_limit ? "needs-human" : "build";
};

export const fromShape: Justify = (_job, dir, _roundDir, to) => {
  if (to === "rejected") {
    need(existsSync(join(dir, "rejection.md")), "rejection.md missing");
  } else {
    need(kv(join(dir, "shape.md"))["STATUS"] === "READY", "shape.md needs STATUS: READY");
  }
  return to;
};

export const fromSpec: Justify = (job, dir, _roundDir, to) => {
  need(existsSync(join(dir, SPEC_FILE)), "spec.md missing");
  need(job.approvals.spec, "spec not approved by the user");
  need(
    job.approvals.spec_sha === fileSha(join(dir, SPEC_FILE)),
    "spec changed since the user approved it",
  );
  job.round = 1;
  makeWorktree(job);
  return to;
};

export const fromBuild: Justify = (job, dir, _roundDir, to) => {
  const build = kv(join(dir, "build.md"));
  if (to === "gate") {
    need(build["STATUS"] === "READY", "build.md needs STATUS: READY");
    const [src] = sourceAndTests(job, job.worktree || repoOf(job));
    if (src.length && !build["NO-TESTS"]) {
      need(
        sectionItems(join(dir, "build.md"), "Tests added").length,
        "build.md needs a `## Tests added` section listing each test and the claim it covers, or `NO-TESTS: <reason>` under the STATUS line",
      );
    }
    job.gate_for = "build";
  } else if (to === "needs-human") {
    need(build["STATUS"] === "BLOCKED", "build.md needs STATUS: BLOCKED");
  }
  return to;
};

export const fromGate: Justify = (job, _dir, roundDir, to) => {
  const gate = kv(join(roundDir, CHECKS_FILE))["GATE"];
  need(gate, "run `job gate` first");
  if (to === "build") {
    need(gate === "FAIL", "gate passed, nothing to rebuild");
    return bumpRound(job);
  }
  need(gate === "PASS", "the gate has not passed");
  return to;
};

export const fromPolish: Justify = (job, dir, roundDir, to) => {
  const status = kv(join(dir, "polish.md"))["STATUS"];
  if (to === "gate") {
    need(status === "DONE", "polish.md needs STATUS: DONE");
    job.polished = true;
    job.gate_for = "polish";
    try {
      rmSync(join(roundDir, CHECKS_FILE), { force: true });
    } catch (err) {
      console.log("logic: cannot remove checks file", err);
    }
  } else if (to === "build") {
    need(status === "REWORK", "polish.md needs STATUS: REWORK");
    return bumpRound(job);
  }
  return to;
};
