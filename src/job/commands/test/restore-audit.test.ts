import { afterAll, beforeAll, expect, test } from "bun:test";
import { appendFileSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BROKEN_SEAL_REASON } from "../../../lib/time.ts";
import { NO_WRITE } from "../../../tick/core/policy.ts";
import { asHuman, job, jobDir, makeRoot, patchJob, readJob, removeRoot } from "./fixture.ts";

let root = "";
const logPath = () => join(root, ".planning", "alphonse", "audit.log");
const problems = (id: string): string[] =>
  JSON.parse(
    asHuman(root, `console.log(JSON.stringify(integrityProblems(loadJob(${JSON.stringify(id)}))));`)
      .out,
  );
const restore = (id: string) => asHuman(root, `cmdRestoreAudit(${JSON.stringify(id)});`);
const unblock = (id: string) => asHuman(root, `cmdUnblock(${JSON.stringify(id)});`);
const append = () => asHuman(root, `writeAudit(STATE, "tick", "tick", "", "probe");`);

function loseHistory(id: string, how: "replace" | "truncate"): void {
  if (how === "truncate") {
    writeFileSync(logPath(), "");
    return;
  }
  const kept = readFileSync(logPath(), "utf8")
    .split("\n")
    .filter((line) => line && !line.includes(`"job": "${id}"`));
  writeFileSync(`${logPath()}.new`, `${kept.join("\n")}\n`);
  renameSync(`${logPath()}.new`, logPath());
}

beforeAll(() => {
  root = makeRoot();
  for (const id of ["ra-1", "ra-2", "ra-3", "ra-4", "ra-5", "ra-6"]) {
    expect(job(root, ["create", id, `Restore ${id}`, "--quick"]).code).toBe(0);
  }
});
afterAll(() => removeRoot(root));

test("appends by separate writers never break the seal", () => {
  expect(append().code).toBe(0);
  expect(append().code).toBe(0);
  expect(problems("ra-1")).toEqual([]);
});

test("a replaced log names the cause first", () => {
  patchJob(root, "ra-1", { stage: "needs-human", parked_from: "spec", note: "x" });
  loseHistory("ra-1", "replace");
  expect(append().code).toBe(0);
  const found = problems("ra-1");
  expect(found[0]).toBe(BROKEN_SEAL_REASON);
  expect(found.length).toBeGreaterThan(1);
  const rows = readFileSync(logPath(), "utf8")
    .split("\n")
    .filter((l) => l.includes("violation"));
  expect(rows).toHaveLength(1);
});

test("restore-audit is refused outside the board and appends nothing", () => {
  const before = readFileSync(logPath(), "utf8");
  const r = job(root, ["restore-audit", "ra-1"]);
  expect(r.code).not.toBe(0);
  expect(r.err).toContain("human action");
  expect(readFileSync(logPath(), "utf8")).toBe(before);
});

test("a restore row written by an agent changes nothing", () => {
  appendFileSync(
    logPath(),
    `${JSON.stringify({ ts: "t", actor: "agent", action: "restore", job: "ra-1", detail: "stage=build spec=- commit=-" })}\n`,
  );
  expect(problems("ra-1")[0]).toBe(BROKEN_SEAL_REASON);
  expect(problems("ra-1").join()).toContain("the audit log says null");
});

test("restore, then unblock, clears the park and enforce leaves the job alone", () => {
  const r = restore("ra-1");
  expect(r.code).toBe(0);
  expect(unblock("ra-1").code).toBe(0);
  expect(problems("ra-1")).toEqual([]);
  expect(asHuman(root, `enforce(loadJob("ra-1"));`).code).toBe(0);
  expect(readJob(root, "ra-1").stage).toBe("build");
});

test("a truncated log with a matching spec approval restores and unblocks", () => {
  const spec = join(jobDir(root, "ra-2"), "spec.md");
  writeFileSync(spec, "STATUS: READY\n\nspec\n");
  const sha = new Bun.CryptoHasher("sha256").update(readFileSync(spec)).digest("hex");
  patchJob(root, "ra-2", {
    stage: "needs-human",
    parked_from: "build",
    note: "x",
    approvals: { spec: "2026-01-01T00:00:00Z", spec_sha: sha },
  });
  loseHistory("ra-2", "truncate");
  expect(append().code).toBe(0);
  expect(problems("ra-2")[0]).toBe(BROKEN_SEAL_REASON);
  expect(restore("ra-2").code).toBe(0);
  expect(unblock("ra-2").code).toBe(0);
  expect(problems("ra-2")).toEqual([]);
});

const refusal = (id: string, message: string): void => {
  const logBefore = readFileSync(logPath(), "utf8");
  const jobBefore = readFileSync(join(jobDir(root, id), "job.json"), "utf8");
  const r = restore(id);
  expect(r.code).not.toBe(0);
  expect(r.err).toContain(message);
  expect(readFileSync(logPath(), "utf8")).toBe(logBefore);
  expect(readFileSync(join(jobDir(root, id), "job.json"), "utf8")).toBe(jobBefore);
};

test("restore refuses a job whose log still has history", () => {
  appendFileSync(
    logPath(),
    `${JSON.stringify({ ts: "t", actor: "agent", action: "start", job: "ra-3", detail: "spec" })}\n`,
  );
  refusal("ra-3", "audit log has history for ra-3; nothing to restore");
});

test("restore refuses when spec.md changed since approval", () => {
  loseHistory("ra-4", "replace");
  patchJob(root, "ra-4", { approvals: { spec: "2026-01-01T00:00:00Z", spec_sha: "0".repeat(64) } });
  refusal("ra-4", "spec.md changed since approval; approve the spec again");
});

test("restore refuses a commit that is not in the repo", () => {
  loseHistory("ra-5", "replace");
  patchJob(root, "ra-5", { commit: "1".repeat(40) });
  refusal("ra-5", `commit ${"1".repeat(40)} not found; commit again from the board`);
});

test("restore refuses a finished job", () => {
  loseHistory("ra-6", "replace");
  patchJob(root, "ra-6", { stage: "rejected" });
  refusal("ra-6", "ra-6 is finished");
});

test("the refusal is identical under every harness, and no harness can write the seal", () => {
  const outcomes = ["claude", "opencode", "kiro"].map((harness) => {
    const r = job(root, ["restore-audit", "ra-3"], { ALPHONSE_HARNESS: harness });
    return [r.code, r.err.trim()];
  });
  expect(new Set(outcomes.map((o) => JSON.stringify(o))).size).toBe(1);
  expect(NO_WRITE).toContain("**/.planning/**/audit.seal");
});

test("unblock re-records a spec approval the log lost, then resumes cleanly", () => {
  const id = "ra-7";
  expect(job(root, ["create", id, "Lost approval", "--quick"]).code).toBe(0);
  const spec = join(jobDir(root, id), "spec.md");
  writeFileSync(spec, "STATUS: READY\n\nspec\n");
  const sha = new Bun.CryptoHasher("sha256").update(readFileSync(spec)).digest("hex");
  appendFileSync(
    logPath(),
    `${JSON.stringify({ ts: "t", actor: "human", action: "start", job: id, detail: "needs-human" })}\n`,
  );
  patchJob(root, id, {
    stage: "needs-human",
    parked_from: "build",
    approvals: { spec: "2026-01-01T00:00:00Z", spec_sha: sha },
  });
  expect(unblock(id).code).toBe(0);
  const rows = readFileSync(logPath(), "utf8").trim().split("\n").slice(-2);
  expect(rows[0]).toContain('"action": "approve"');
  expect(rows[0]).toContain("spec re-recorded at unblock");
  expect(rows[1]).toContain('"action": "unblock"');
  expect(problems(id)).toEqual([]);
});

test("unblock refuses a re-park and changes nothing when the spec was edited", () => {
  const id = "ra-8";
  expect(job(root, ["create", id, "Edited spec", "--quick"]).code).toBe(0);
  appendFileSync(
    logPath(),
    `${JSON.stringify({ ts: "t", actor: "human", action: "start", job: id, detail: "needs-human" })}\n`,
  );
  patchJob(root, id, {
    stage: "needs-human",
    parked_from: "build",
    approvals: { spec: "2026-01-01T00:00:00Z", spec_sha: "0".repeat(64) },
  });
  const logBefore = readFileSync(logPath(), "utf8");
  const jobBefore = readFileSync(join(jobDir(root, id), "job.json"), "utf8");
  const r = unblock(id);
  expect(r.code).not.toBe(0);
  expect(r.err).toContain("would be parked again");
  expect(r.err).toContain("spec approval in job.json does not match");
  expect(readFileSync(logPath(), "utf8")).toBe(logBefore);
  expect(readFileSync(join(jobDir(root, id), "job.json"), "utf8")).toBe(jobBefore);
});

test("unblock refuses a commit that does not match the log", () => {
  const id = "ra-9";
  expect(job(root, ["create", id, "Commit drift", "--quick"]).code).toBe(0);
  appendFileSync(
    logPath(),
    `${JSON.stringify({ ts: "t", actor: "human", action: "start", job: id, detail: "needs-human" })}\n`,
  );
  patchJob(root, id, { stage: "needs-human", parked_from: "build", commit: "2".repeat(40) });
  const logBefore = readFileSync(logPath(), "utf8");
  const r = unblock(id);
  expect(r.code).not.toBe(0);
  expect(r.err).toContain("commit in job.json does not match");
  expect(readFileSync(logPath(), "utf8")).toBe(logBefore);
  expect(readJob(root, id).stage).toBe("needs-human");
});
