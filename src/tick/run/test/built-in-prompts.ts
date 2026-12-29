import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { SKILLS_DIR, STAGE_RULES } from "../../../job/pipeline/pipeline.ts";
import { isObj, txt } from "../../../lib/value.ts";
import { stagePrompt } from "../prompt.ts";

const REPO_ROOT = join(import.meta.dir, "..", "..", "..", "..");
const NODES_DIR = join(REPO_ROOT, "nodes");
const JOB_BIN = join(REPO_ROOT, "bin", "job");
const GOLDEN_JOB_ID = "golden-job";

const normalizePaths = (text: string): string =>
  text.replaceAll(JOB_BIN, "<job>").replaceAll(SKILLS_DIR, "<skills>");

function tailAfterSharedRules(prompt: string): string {
  const at = prompt.indexOf(STAGE_RULES);
  if (at < 0) {
    throw new Error("stage prompt is missing the shared stage rules");
  }
  return prompt.slice(at + STAGE_RULES.length).trim();
}

/** Every built-in stage prompt as one text. Project settings change it, so call it in an empty project. */
export function builtInPrompts(): string {
  const nodes = readdirSync(NODES_DIR)
    .filter((name) => name.endsWith(".json"))
    .sort()
    .map((name) => {
      const parsed: unknown = JSON.parse(readFileSync(join(NODES_DIR, name), "utf8"));
      if (!isObj(parsed)) {
        throw new Error(`${name} must hold an object`);
      }
      const id = txt(parsed["id"]);
      return { id, prompt: stagePrompt(GOLDEN_JOB_ID, id, txt(parsed["hint"])) };
    });
  const build = nodes.find((node) => node.id === "build");
  if (!build) {
    throw new Error("no build node is defined");
  }
  const sections = [
    `=== build full prompt ===\n${normalizePaths(build.prompt)}`,
    ...nodes.map(
      (node) => `=== ${node.id} ===\n${normalizePaths(tailAfterSharedRules(node.prompt))}`,
    ),
  ];
  return `${sections.join("\n\n")}\n`;
}
