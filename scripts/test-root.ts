import { realpathSync } from "node:fs";
import { owningProject } from "../src/lib/root.ts";

// Alphonse's own tests can run inside a job's worktree. Without this they would read and write the
// live project that owns the job.
const here = realpathSync(process.cwd());
const isInsideJobWorktree = owningProject(here) !== here;
if (!process.env["ALPHONSE_ROOT"] && isInsideJobWorktree) {
  process.env["ALPHONSE_ROOT"] = here;
}
