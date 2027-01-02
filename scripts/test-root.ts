import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { owningProject } from "../src/lib/root.ts";

// Alphonse's own tests can run inside a job's worktree. Without this they would read and write the
// live project that owns the job.
const here = realpathSync(process.cwd());
const isInsideJobWorktree = owningProject(here) !== here;
if (!process.env["ALPHONSE_ROOT"] && isInsideJobWorktree) {
  process.env["ALPHONSE_ROOT"] = here;
}

// A test whose `git init` fails must not fall through to a repository above its temp folder: one
// that did committed to the real project.
const temp = realpathSync(tmpdir());
process.env["GIT_CEILING_DIRECTORIES"] = temp;

const probe = mkdtempSync(join(temp, "alphonse-git-probe-"));
const made = Bun.spawnSync(["git", "init", "-q"], { cwd: probe });
rmSync(probe, { recursive: true, force: true });
if (made.exitCode !== 0) {
  throw new Error(`no test was run: git init fails in ${temp}: ${made.stderr.toString().trim()}`);
}
