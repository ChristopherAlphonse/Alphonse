import {
  accessSync,
  chmodSync,
  constants,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { findOwner } from "../../job/owners.ts";
import { SKILLS_DIR, missingSkills, pipelineSkills } from "../../job/pipeline/pipeline.ts";
import { projectSkillProblems } from "../../job/pipeline/project-skills.ts";
import { JSON_INDENT, formatJson } from "../../lib/json.ts";
import { STAGE_VARIABLE, currentStage } from "../../lib/stage-env.ts";
import { type Obj } from "../../lib/value.ts";
import { BIN, CONFIG, HARNESSES, ROOT, die, isHarness } from "../core/env.ts";
import { detectChecks } from "./detect-checks.ts";
import { out } from "./fs-util.ts";
import { harnessFor } from "./harness.ts";
import { cmdInstall } from "./policy.ts";
import { cmdAlias, cmdLinkSkills } from "./shell-setup.ts";

const EXECUTE_BITS = 0o111;
const SHEBANG = "#!";

/** A fresh checkout or a new script can lack the executable bit, and agents may not run chmod themselves. */
function makeScriptsExecutable(): void {
  for (const name of readdirSync(BIN)) {
    const file = join(BIN, name);
    if (!statSync(file).isFile()) {
      continue;
    }
    try {
      accessSync(file, constants.X_OK);
    } catch {
      if (readFileSync(file).subarray(0, SHEBANG.length).toString() === SHEBANG) {
        chmodSync(file, statSync(file).mode | EXECUTE_BITS);
        out(`setup: made ${name} executable`);
      }
    }
  }
}

function writeConfig(given?: string): void {
  const chosen = given ?? findOwner()?.harness;
  if (!isHarness(chosen)) {
    die(`could not tell which harness this is. Run \`tick setup ${HARNESSES.join("|")}\`.`);
  }
  const cfg: Obj = { harness: chosen };
  const checks = detectChecks();
  if (checks) {
    cfg["checks"] = checks;
  }
  mkdirSync(dirname(CONFIG), { recursive: true });
  writeFileSync(CONFIG, `${formatJson(cfg, { indent: JSON_INDENT })}\n`);
  out(`wrote config.json: ${formatJson(cfg)}`);
}

/**
 * Brings a project's generated files, skill links and shell alias up to date. Inside a stage pass it
 * changes nothing, since the sandbox refuses those writes, and says so for anyone who ran it by
 * hand; the session start hook discards that line.
 */
export function cmdSetup(given?: string): void {
  const stage = currentStage();
  if (stage) {
    out(
      `setup: skipped, because ${STAGE_VARIABLE}=${stage} marks a stage pass. In your own terminal, run \`unset ${STAGE_VARIABLE}\` and try again.`,
    );
    return;
  }
  makeScriptsExecutable();
  if (!existsSync(CONFIG)) {
    writeConfig(given);
  }
  const harness = harnessFor(given);
  // Always install: it writes only the files that differ, so stage agents follow nodes/ and the generator.
  cmdInstall(harness);
  const missing = missingSkills(pipelineSkills(ROOT));
  if (missing.length) {
    out(`warning: skills not found in ${SKILLS_DIR}: ${missing.join(", ")}`);
  }
  for (const problem of projectSkillProblems(ROOT)) {
    out(`warning: ${problem}`);
  }
  out(`setup: ${harness} policy ok`);
  cmdLinkSkills();
  cmdAlias();
}
