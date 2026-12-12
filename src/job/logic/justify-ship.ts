import { existsSync } from "node:fs";
import { join } from "node:path";
import { EXIT, need } from "../../lib/errors.ts";
import { branchHasCommit, fingerprint, git } from "../repo/repo.ts";
import { CHECKS_FILE, kv } from "../state.ts";
import { type Justify, bumpRound } from "./justify-stages.ts";

const STDERR_TAIL_CHARS = 200;

const revParse = (ref: string, cwd: string): string => {
  const res = git(["rev-parse", ref], cwd);
  need(
    res.code === EXIT.ok,
    `git rev-parse failed: ${res.stderr.trim().slice(-STDERR_TAIL_CHARS)}`,
  );
  return res.stdout.trim();
};

export const fromShip: Justify = (job, dir, roundDir, to) => {
  if (to === "ready") {
    need(existsSync(join(dir, "pr-body.md")), "pr-body.md missing");
    let tip = job.commit;
    if (!tip && branchHasCommit(job)) {
      // An agent's commit gets the same check as the Commit locally button: what ships is what the gate passed.
      const wt = job.worktree ?? "";
      const checks = kv(join(roundDir, CHECKS_FILE));
      need(checks["GATE"] === "PASS", "no passing gate in this round: run `job gate` first");
      const tree = fingerprint(wt);
      need(tree === checks["TREE"], "the worktree changed since the gate passed: rerun `job gate`");
      need(
        revParse("HEAD^{tree}", wt) === tree,
        "the worktree has uncommitted changes: commit them, then rerun `job gate`",
      );
      tip = revParse("HEAD", wt);
    }
    need(tip, "nothing committed: commit the branch or click Commit locally");
    job.tip = tip;
  } else if (to === "build") {
    return bumpRound(job);
  }
  return to;
};
