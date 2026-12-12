import { existsSync } from "node:fs";
import { readJson } from "../../lib/json.ts";
import { isObj, txt } from "../../lib/value.ts";
import { CONFIG, HARNESSES, type Harness, die, isHarness } from "../core/env.ts";

export function harnessFor(given?: string): Harness {
  if (given !== undefined && !isHarness(given)) {
    die(`unknown harness '${given}', expected one of ${HARNESSES.join(", ")}`);
  }
  const cfg: unknown = existsSync(CONFIG) ? readJson(CONFIG) : {};
  const chosen = isObj(cfg) ? cfg["harness"] : null;
  if (chosen === null || chosen === undefined) {
    die(`set harness in config.json (${CONFIG}): one of ${HARNESSES.join(", ")}`);
  }
  if (!isHarness(chosen)) {
    die(`harness in config.json is '${txt(chosen)}', expected one of ${HARNESSES.join(", ")}`);
  }
  if (given !== undefined && given !== chosen) {
    die(`config.json says harness '${txt(chosen)}', not '${given}'`);
  }
  return chosen;
}
