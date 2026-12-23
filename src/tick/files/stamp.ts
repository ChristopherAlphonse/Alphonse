import { createHash } from "node:crypto";
import { NODES, STAGE_RULES, loadCatalog, pipelineBytes } from "../../job/pipeline/pipeline.ts";
import { projectSkillsPrompt } from "../../job/pipeline/project-skills.ts";
import { formatJson } from "../../lib/json.ts";
import { ROOT } from "../core/env.ts";
import { pipelineStages, skillText } from "./stages.ts";

const GEN_VERSION = "alphonse-gen v1";
export const STAMP = /alphonse-gen v\d+ sha256:[0-9a-f]{64}/;

export function stamp(): string {
  const data = Buffer.concat([
    pipelineBytes(ROOT),
    Buffer.from(
      pipelineStages()
        .map(({ sid, skill }) => `${skillText(skill)}${projectSkillsPrompt(ROOT, sid)}`)
        .join("\0"),
    ),
    Buffer.from(formatJson([NODES, loadCatalog(), STAGE_RULES], { sortKeys: true })),
  ]);
  const digest = createHash("sha256")
    .update(Buffer.concat([Buffer.from(`${GEN_VERSION}\0`), data]))
    .digest("hex");
  return `${GEN_VERSION} sha256:${digest}`;
}
