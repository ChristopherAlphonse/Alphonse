import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CLIS } from "../task.ts";

const EXECUTABLE_MODE = 0o755;

/** A folder with `claude`, `opencode` and `kiro-cli` scripts that all run fake-cli.ts. Put it first on PATH. */
export function fakeBin(): string {
  const dir = mkdtempSync(join(tmpdir(), "eval-fake-bin-"));
  const fake = join(import.meta.dir, "fake-cli.ts");
  for (const cli of CLIS) {
    writeFileSync(join(dir, cli), `#!/bin/sh\nexec "${process.execPath}" "${fake}" ${cli} "$@"\n`, {
      mode: EXECUTABLE_MODE,
    });
  }
  return dir;
}
