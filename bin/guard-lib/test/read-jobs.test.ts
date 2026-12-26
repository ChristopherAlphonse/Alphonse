import * as fs from "node:fs";
import { expect, spyOn, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkPush } from "../git.ts";
import { checkPeers } from "../peers.ts";
import { blockReason } from "./blocks.ts";

const JOB_IDS = ["a", "b"];

test("every segment and both checks share one read of each job file", () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "guard-read-jobs-")));
  const savedRoot = process.env["ALPHONSE_ROOT"];
  delete process.env["ALPHONSE_ROOT"];
  for (const id of JOB_IDS) {
    const dir = join(root, ".planning", "alphonse", "jobs", id);
    mkdirSync(dir, { recursive: true });
    mkdirSync(join(root, id));
    const job = { worktree: join(root, id), branch: `feature/${id}` };
    writeFileSync(join(dir, "job.json"), JSON.stringify(job));
  }
  const reads = spyOn(fs, "readFileSync");
  try {
    const cwd = join(root, "a");
    const reasons = ["git push origin feature/a", "git push origin feature/a", "cat ../b/x.ts"].map(
      (segment) =>
        blockReason(() => {
          checkPush(segment, cwd);
          checkPeers(segment, cwd);
        }),
    );
    expect(reasons).toEqual([null, null, expect.stringContaining("worktree of job b")]);
    const jobReads = reads.mock.calls.filter(([path]) => String(path).endsWith("job.json"));
    expect(jobReads).toHaveLength(JOB_IDS.length);
  } finally {
    reads.mockRestore();
    if (savedRoot !== undefined) {
      process.env["ALPHONSE_ROOT"] = savedRoot;
    }
    rmSync(root, { recursive: true, force: true });
  }
});
