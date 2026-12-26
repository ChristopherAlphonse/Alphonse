import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { need } from "../../lib/errors.ts";
import { makeWorktree } from "../repo/repo.ts";
import { CHECKS_FILE, type Job, SPEC_FILE, addLesson, fileSha, kv } from "../state.ts";
import { REPAIR_STAGE } from "./repair.ts";

export type Justify = (job: Job, dir: string, roundDir: string, to: string) => string;

export const bumpRound = (job: Job, to = "build"): string => {
  job.round += 1;
  return job.round > job.round_limit ? "needs-human" : to;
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

export const outcome = (job: Job, stage: string): string =>
  job.outcome?.stage === stage ? job.outcome.status : "";

const reportWith = (status: string): string => `run \`job status <id> ${status}\` first`;

export const fromBuild: Justify = (job, _dir, _roundDir, to) => {
  const status = outcome(job, "build");
  if (to === "gate") {
    need(status === "READY", reportWith("READY"));
    job.no_tests = job.outcome?.why ?? "";
    job.gate_for = "build";
  } else if (to === "needs-human") {
    need(status === "BLOCKED", reportWith("BLOCKED <why>"));
    job.note = job.outcome?.why || job.note;
  }
  return to;
};

export const fromGate: Justify = (job, _dir, roundDir, to) => {
  const gate = kv(join(roundDir, CHECKS_FILE))["GATE"];
  need(gate, "run `job gate` first");
  if (to === REPAIR_STAGE) {
    need(gate === "FAIL", "gate passed, nothing to repair");
    return bumpRound(job, REPAIR_STAGE);
  }
  need(gate === "PASS", "the gate has not passed");
  return to;
};

export const fromRepair: Justify = (job, _dir, _roundDir, to) => {
  const status = outcome(job, REPAIR_STAGE);
  if (to === "gate") {
    need(status === "READY", reportWith("READY"));
    job.no_tests = job.outcome?.why || job.no_tests || "";
  } else if (to === "build") {
    need(status === "REWORK", reportWith("REWORK <why>"));
    addLesson(job.id, `Round ${job.round}: repair sent it back`, [job.outcome?.why ?? ""]);
  } else if (to === "needs-human") {
    need(status === "BLOCKED", reportWith("BLOCKED <why>"));
    job.note = job.outcome?.why || job.note;
  }
  return to;
};

export const fromPolish: Justify = (job, _dir, roundDir, to) => {
  const status = outcome(job, "polish");
  if (to === "gate") {
    need(status === "DONE", reportWith("DONE"));
    job.polished = true;
    job.gate_for = "polish";
    try {
      rmSync(join(roundDir, CHECKS_FILE), { force: true });
    } catch (err) {
      console.log("logic: cannot remove checks file", err);
    }
  } else if (to === "build") {
    need(status === "REWORK", reportWith("REWORK <why>"));
    addLesson(job.id, `Round ${job.round}: polish sent it back`, [job.outcome?.why ?? ""]);
    return bumpRound(job);
  }
  return to;
};
