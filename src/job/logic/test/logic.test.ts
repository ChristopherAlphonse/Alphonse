import { expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { reviewFindings } from ".././findings.ts";
import { auditedState, integrityProblems } from ".././integrity.ts";

const lines = [
  { job: "a", action: "create", actor: "agent", detail: "" },
  { job: "a", action: "advance", actor: "agent", detail: "shape -> spec" },
  { job: "a", action: "approve", actor: "human", detail: "" },
  { job: "a", action: "commit", actor: "human", detail: "abc123" },
  { job: "b", action: "start", actor: "agent", detail: "build" },
  { job: "b", action: "unblock", actor: "human", detail: "needs-human -> gate; ok" },
  { job: "b", action: "approve", actor: "agent", detail: "" },
  { job: "c", action: "violation", actor: "agent", detail: "" },
  { job: "c", action: "unblock", actor: "human", detail: "no target" },
];

test("auditedState replays the audit log per job", () => {
  expect(auditedState("a", lines)).toEqual({ stage: "spec", spec: true, commit: "abc123" });
  expect(auditedState("b", lines)).toEqual({ stage: "gate", spec: false, commit: null });
  expect(auditedState("c", lines).stage).toBe("build");
  expect(auditedState("none", lines)).toEqual({ stage: null, spec: false, commit: null });
});

test("integrityProblems names each mismatch with the audit log", () => {
  const job = {
    id: "a",
    stage: "build",
    approvals: {},
    commit: null,
    worktree: null,
    branch: null,
  };
  expect(integrityProblems(job, lines)).toEqual([
    "job.json says build but the audit log says spec",
    "spec approval in job.json does not match a human approval in the audit log",
    "commit in job.json does not match a human commit in the audit log",
  ]);
});

test("reviewFindings blocks only on verified blocker or major findings", () => {
  const path = join(mkdtempSync(join(tmpdir(), "findings-")), "build-review.md");
  writeFileSync(
    path,
    [
      "- [blocker] a.ts:4 broken VERIFIED (read)",
      "- [major] b.ts:9 bad VERIFIED (ran) [ASSUMPTION]",
      "- [minor] c.ts:1 nit VERIFIED (read)",
      "not a finding",
    ].join("\n"),
  );
  expect(reviewFindings(path).map((finding) => [finding.file, finding.blocks])).toEqual([
    ["a.ts", true],
    ["b.ts", false],
    ["c.ts", false],
  ]);
  expect(reviewFindings("/nonexistent/x.md")).toEqual([]);
});
