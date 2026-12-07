import { join, resolve } from "node:path";

export const REPO = resolve(import.meta.dir, "..", "..");
export const EVALS = join(REPO, "evals");
export const TICK_SCRIPT = join(REPO, "bin", "tick.ts");
