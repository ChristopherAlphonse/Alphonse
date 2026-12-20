import { JSON_INDENT, formatJson } from "../../lib/json.ts";
import { type Json } from "../../lib/value.ts";
import { SKILL } from "../core/env.ts";
import { WRITE_AREAS, kiroPermissions } from "../core/policy.ts";
import { GUARD_DIR, guardCommand, guardRules } from "./guard.ts";
import { type Files, withNotices } from "./shared.ts";
import { stamp } from "./stamp.ts";
import { EXPLORE_AGENT, areaOf, pickModel, pipelineStages, stagePrompt } from "./stages.ts";

export const KIRO_TOOLS = ["read", "write", "shell", "grep", "glob", "subagent"];
const STAGE_TOOLS = KIRO_TOOLS.filter((tool) => tool !== "subagent"); // only the orchestrator spawns agents
const EXPLORE_AREA = "notes";
const EXPLORE_TIER = "small";
const EXPLORE_DESCRIPTION =
  "Read-only search across many files. Give it a question; it answers with the conclusion and the file:line evidence, not the files.";
const EXPLORE_PROMPT = [
  "You are the alphonse explore agent. You only read: find what the question asks across the repository and answer it.",
  "Answer with the conclusion first, then the evidence as file:line references and the shortest quotes that prove it.",
  "Never paste whole files or long listings: the agent that asked keeps only your answer, so every line you return costs its context.",
  "If the files do not settle the question, say what you searched and what is still unknown.",
].join(" ");
const KIRO_EXPLORE_TOOLS = ["read", "grep", "glob"];
const KIRO_TIER: Record<string, string> = {
  large: "claude-opus-5.5",
  mid: "claude-sonnet-5.5",
  small: "claude-haiku-4.5",
};

function kiroStageFiles(): Files {
  const files: Files = {};
  for (const [area, globs] of Object.entries(WRITE_AREAS)) {
    files[`${GUARD_DIR}/${SKILL}-guard-${area}.json`] = guardRules(globs);
  }
  const mark = stamp();
  for (const stage of pipelineStages()) {
    const { sid } = stage;
    const area = areaOf(sid);
    const agent: Json = {
      name: `${SKILL}-${sid}`,
      description: `Alphonse ${sid} stage agent. ${mark}`,
      prompt: stagePrompt(stage, area),
      model: pickModel(KIRO_TIER, sid),
      tools: STAGE_TOOLS,
      resources: [],
      hooks: {
        preToolUse: [
          {
            matcher: "*",
            command: guardCommand(`${GUARD_DIR}/${SKILL}-guard-${area}.json`),
          },
        ],
      },
      permissions: kiroPermissions(WRITE_AREAS[area] ?? null),
    };
    files[`.kiro/agents/${SKILL}-${sid}.json`] = `${formatJson(agent, { indent: JSON_INDENT })}\n`;
  }
  const explore: Json = {
    name: EXPLORE_AGENT,
    description: `${EXPLORE_DESCRIPTION} ${mark}`,
    prompt: EXPLORE_PROMPT,
    model: KIRO_TIER[EXPLORE_TIER] ?? "",
    tools: KIRO_EXPLORE_TOOLS,
    resources: [],
    hooks: {
      preToolUse: [
        {
          matcher: "*",
          command: guardCommand(`${GUARD_DIR}/${SKILL}-guard-${EXPLORE_AREA}.json`),
        },
      ],
    },
    permissions: { rules: [{ capability: "fs_read", effect: "allow" }] },
  };
  files[`.kiro/agents/${EXPLORE_AGENT}.json`] = `${formatJson(explore, { indent: JSON_INDENT })}\n`;
  return files;
}

/**
 * Builds the Kiro stage agents: one `.kiro/agents/alphonse-<stage>.json` per pipeline stage, the
 * read-only explore agent, and a `.kiro/hooks/alphonse-guard-<area>.json` rules file per write area.
 */
export const stageFiles = (): Files => withNotices(kiroStageFiles());
