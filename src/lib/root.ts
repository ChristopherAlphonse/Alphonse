import { existsSync, realpathSync } from "node:fs";
import { join, resolve, sep } from "node:path";

const WORKTREES_SEGMENT = `${sep}.worktrees${sep}`;

/**
 * The project a folder belongs to: for a folder inside a job's worktree
 * (`<project>/.worktrees/<job>`), the project that owns the job, otherwise the folder itself.
 *
 * Some agent CLIs keep a shell in the folder of its last `cd`, so a stage agent often runs `job`
 * from its worktree. Git cannot answer this: a `--repo` job's worktree belongs to another
 * repository. With nested projects the outermost one wins.
 */
export function owningProject(folder: string): string {
  const here = realpathSync(resolve(folder));
  const path = `${here}${sep}`;
  let at = path.indexOf(WORKTREES_SEGMENT);
  while (at >= 0) {
    const project = path.slice(0, at);
    if (existsSync(join(project, ".planning", "alphonse", "jobs"))) {
      return project;
    }
    at = path.indexOf(WORKTREES_SEGMENT, at + 1);
  }
  return here;
}

/** The root every command works in: `ALPHONSE_ROOT` when set, else {@link owningProject} of the current folder. */
export function projectRoot(): string {
  const explicit = process.env["ALPHONSE_ROOT"];
  return explicit ? realpathSync(resolve(explicit)) : owningProject(process.cwd());
}
