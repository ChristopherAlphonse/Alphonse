import { existsSync } from "node:fs";
import { type Obj, txt } from "../../lib/value.ts";
import { gitFiles, git } from "../repo/repo.ts";
import { type Job, auditLines } from "../state.ts";

const LISTED_PATHS = 5;

const AUDIT_STAGE: Record<string, string> = {
  create: "shape",
  "create-review": "scope",
  "create-prove": "prove",
  violation: "needs-human",
  retire: "rejected",
};

const UNBLOCK_TARGET = /-> (?<to>\S+?);/;

type Audited = { stage: string | null; spec: boolean; commit: string | null };

export function auditedState(jid: string, lines: Obj[] = auditLines()): Audited {
  const st: Audited = { stage: null, spec: false, commit: null };
  for (const entry of lines) {
    if (entry["job"] !== jid) {
      continue;
    }
    const action = txt(entry["action"]);
    const human = entry["actor"] === "human";
    const detail = txt(entry["detail"]);
    if (action === "start") {
      st.stage = detail;
    } else if (action in AUDIT_STAGE) {
      st.stage = AUDIT_STAGE[action] ?? null;
    } else if (action === "advance") {
      const [, advancedTo] = detail.split(" -> ");
      st.stage = advancedTo ?? null;
    } else if (action === "unblock") {
      st.stage = UNBLOCK_TARGET.exec(detail)?.groups?.["to"] ?? "build";
    } else if (action === "approve" && human) {
      st.spec = true;
    } else if (action === "commit" && human) {
      st.commit = detail;
    }
  }
  return st;
}

function worktreeProblems(job: CheckedJob, wt: string): string[] {
  const probs: string[] = [];
  const want = job.branch ? `refs/heads/${job.branch}` : "";
  if (git(["symbolic-ref", "-q", "HEAD"], wt).stdout.trim() !== want) {
    probs.push("worktree is not on the job's branch");
  }
  if (job.review) {
    // Compare to the reviewed commit, so a commit cannot hide an edit to tracked files.
    const edited = gitFiles(["diff", "--name-only", "-z", job.review.head], wt);
    if (edited.length) {
      probs.push(`a reviewer edited tracked files: ${edited.slice(0, LISTED_PATHS).join(", ")}`);
    }
  }
  return probs;
}

type CheckedJob = Pick<
  Job,
  "id" | "stage" | "approvals" | "commit" | "worktree" | "branch" | "review"
>;

export function integrityProblems(job: CheckedJob, lines?: Obj[]): string[] {
  const probs: string[] = [];
  const audited = auditedState(job.id, lines);
  if (audited.stage !== job.stage) {
    probs.push(`job.json says ${job.stage} but the audit log says ${audited.stage}`);
  }
  if (Boolean(job.approvals.spec) !== audited.spec) {
    probs.push("spec approval in job.json does not match a human approval in the audit log");
  }
  if ((job.commit || null) !== audited.commit) {
    probs.push("commit in job.json does not match a human commit in the audit log");
  }
  if (job.worktree && existsSync(job.worktree)) {
    probs.push(...worktreeProblems(job, job.worktree));
  }
  return probs;
}
