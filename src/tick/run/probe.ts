import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { replaceFile } from "../../lib/plain-file.ts";
import { homedir } from "node:os";
import { join } from "node:path";
import { formatJson, readJson } from "../../lib/json.ts";
import { sandboxSettings } from "../../job/sandbox.ts";
import { SBX_PROGRAM } from "../../job/sbx.ts";
import { SKILL_DIR } from "../../job/state.ts";
import { obj } from "../../lib/value.ts";
import { type Harness, SKILLS_HOME, die } from "../core/env.ts";
import { runAgent } from "./agent.ts";
import { customStageCommand, stageArgv } from "./argv.ts";
import { runAsTier } from "./stage-pass.ts";
import { STATE, log } from "./state.ts";

const PROBE_TIER = "small";
const WRITTEN_SHOWN = 200;

const oneLine = (text: string): string => text.replaceAll(/\s+/g, " ").trim();

/*
 * A small model may wrap the line or put quotes around it. The `description:` key must still be
 * there: a CLI's own skill list can show the text without it, so the text alone is no proof.
 */
const holdsLine = (got: string, line: string): boolean => oneLine(got).includes(oneLine(line));

function cliVersion(harness: Harness): string {
  const [program = ""] = stageArgv(customStageCommand(), harness, "");
  if (!Bun.which(program)) {
    die(`${program} is not on PATH`);
  }
  const result = Bun.spawnSync([program, "--version"]);
  return result.stdout.toString().trim() || `${program} (no version)`;
}

export async function probeCli(harness: Harness, signal?: AbortSignal): Promise<void> {
  const version = cliVersion(harness);
  const record = join(STATE, "probe.json");
  const seen = existsSync(record) ? obj(readJson(record)) : {};
  if (seen[harness] === version) {
    return;
  }
  const installed = join(homedir(), SKILLS_HOME[harness], "alphonse", "SKILL.md");
  const { enabled, runner } = sandboxSettings();
  const isHomeHidden = enabled && runner === SBX_PROGRAM;
  const source = isHomeHidden ? join(SKILL_DIR, "SKILL.md") : installed;
  const want = existsSync(source)
    ? (readFileSync(source, "utf8")
        .split("\n")
        .find((line) => line.startsWith("description:")) ?? "")
    : "";
  const dir = join(STATE, "probe");
  const target = join(dir, "out.txt");
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const prompt = want
    ? `Read the file ${source} and write the line of it that starts with description: to ${target}, exactly, nothing else. Do nothing more.`
    : `Write the word ok to ${target}, exactly, nothing else. Do nothing more.`;
  log(harness, `probe: ${version}`);
  const code = await runAgent(
    harness,
    prompt,
    { source: "probe" },
    signal,
    runAsTier(harness, PROBE_TIER),
  );
  const got = existsSync(target) ? readFileSync(target, "utf8").trim() : null;
  rmSync(dir, { recursive: true, force: true });
  const failedBeforeWriting = code !== 0 && got === null;
  if (failedBeforeWriting) {
    die(
      `${version} exited with code ${code} before the permission check finished. See its output above.`,
    );
  }
  if (got === null) {
    die(
      `${version}: a stage agent could not write a file, so every stage would stall. Run \`tick doctor\`: if the agent sandbox fails there, fix that first; otherwise its permission rules changed: fix them in src/tick/core/policy.ts, run \`tick install\`, then start the loop again.`,
    );
  }
  if (!holdsLine(got, want || "ok")) {
    die(
      `${version}: a stage agent could not read ${source}, so stages cannot use their skills. It wrote ${JSON.stringify(got.slice(0, WRITTEN_SHOWN))} instead of the description line. If sandbox.deny_read in config.json covers it, take it out; otherwise its permission rules changed: fix them in src/tick/files/policy-files.ts, run \`tick install\`, then start the loop again.`,
    );
  }
  replaceFile(record, formatJson({ ...seen, [harness]: version }));
  log(harness, `probe ok: ${version}`);
}
