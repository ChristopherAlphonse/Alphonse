import { existsSync } from "node:fs";
import { join } from "node:path";
import { EXIT, need } from "../../lib/errors.ts";
import { resealAudit } from "../../lib/time.ts";
import { auditedState, restoreDetail } from "../logic/integrity.ts";
import { git } from "../repo/repo.ts";
import { SPEC_FILE, STATE, TERMINAL, audit, fileSha, jobdir, loadJob, repoOf } from "../state.ts";
import { announceBoard, humanOnly, serialized } from "./shared.ts";

export function cmdRestoreAudit(jid: string): void {
  serialized(() => {
    humanOnly();
    const job = loadJob(jid);
    need(!TERMINAL.has(job.stage), `${jid} is finished`);
    need(auditedState(jid).stage === null, `audit log has history for ${jid}; nothing to restore`);
    const spec = join(jobdir(jid), SPEC_FILE);
    const specChanged =
      Boolean(job.approvals.spec) &&
      !(existsSync(spec) && job.approvals.spec_sha === fileSha(spec));
    need(!specChanged, "spec.md changed since approval; approve the spec again");
    const commitMissing =
      job.commit && git(["cat-file", "-e", `${job.commit}^{commit}`], repoOf(job)).code !== EXIT.ok;
    need(!commitMissing, `commit ${job.commit} not found; commit again from the board`);
    audit("restore", jid, restoreDetail(job));
    resealAudit(STATE);
    console.log(`${jid}: audit history restored at ${job.stage}`);
    announceBoard();
  });
}
