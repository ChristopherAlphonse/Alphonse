import { pyDumps } from "../../lib/json.ts";
import { type Json, type Obj } from "../../lib/value.ts";
import { type Harness, SKILL } from "../core/env.ts";
import { NO_WRITE, WRITE_AREAS, kiroPermissions, opencodeRules } from "../core/policy.ts";
import { GUARD_DIR, guardCommand, guardRules } from "./guard.ts";
import { type Files, withNotices } from "./shared.ts";
import { stamp } from "./stamp.ts";
import { areaOf, pickModel, pipelineStages, stagePrompt } from "./stages.ts";

export const KIRO_TOOLS = ["read", "write", "shell", "grep", "glob", "subagent"];
const STAGE_TOOLS = KIRO_TOOLS.filter((tool) => tool !== "subagent"); // only the orchestrator spawns agents
const CLAUDE_TOOLS = [
  "Bash",
  "Read",
  "Write",
  "Edit",
  "Glob",
  "Grep",
  "NotebookEdit",
  "TodoWrite",
  "Skill",
];
const OPENCODE_DROPPED = ["task", "webfetch", "websearch", "codesearch"];
const CLAUDE_TIER: Record<string, string> = {
  large: "opus",
  mid: "sonnet",
  small: "haiku",
};
const KIRO_TIER: Record<string, string> = {
  large: "claude-opus-5.5",
  mid: "claude-sonnet-5.5",
  small: "claude-haiku-4.5",
};

function kiroStageFiles(): Files {
  const files: Files = {};
  for (const [area, globs] of Object.entries(WRITE_AREAS)) {
    files[`${GUARD_DIR.kiro}/${SKILL}-guard-${area}.json`] = guardRules("kiro", globs);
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
            command: guardCommand("kiro", `${GUARD_DIR.kiro}/${SKILL}-guard-${area}.json`),
          },
        ],
      },
      permissions: kiroPermissions(WRITE_AREAS[area] ?? null),
    };
    files[`.kiro/agents/${SKILL}-${sid}.json`] = `${pyDumps(agent, { indent: 2 })}\n`;
  }
  return files;
}

function claudeStageFiles(): Files {
  const mark = stamp();
  const files: Files = {};
  for (const stage of pipelineStages()) {
    const { sid } = stage;
    const model = pickModel(CLAUDE_TIER, sid);
    const head = [
      `name: ${SKILL}-${sid}`,
      `description: Alphonse ${sid} stage agent. ${mark}`,
      `tools: ${CLAUDE_TOOLS.join(", ")}`,
      ...(model ? [`model: ${model}`] : []), // no model the CLI has: it runs its own default
    ];
    files[`.claude/agents/${SKILL}-${sid}.md`] =
      `---\n${head.join("\n")}\n---\n\n${stagePrompt(stage, areaOf(sid))}\n`;
  }
  return files;
}

export function opencodeStageAgents(): Obj {
  const mark = stamp();
  const shell: Obj = {};
  for (const rule of opencodeRules()) {
    if (rule.action === "shell") {
      shell[rule.resource] = rule.effect;
    }
  }
  const agents: Obj = {};
  for (const stage of pipelineStages()) {
    const { sid } = stage;
    const area = areaOf(sid);
    const edit: Obj = { "*": "deny" };
    for (const glob of WRITE_AREAS[area] ?? []) {
      edit[glob] = "allow";
    }
    for (const glob of NO_WRITE) {
      edit[glob] = "deny";
    }
    agents[`${SKILL}-${sid}`] = {
      description: `Alphonse ${sid} stage agent. ${mark}`,
      mode: "subagent",
      prompt: stagePrompt(stage, area),
      tools: Object.fromEntries(OPENCODE_DROPPED.map((tool) => [tool, false])),
      permission: { edit, bash: shell },
    };
  }
  return agents;
}

const STAGE_FILES: Record<Harness, () => Files> = {
  kiro: kiroStageFiles,
  claude: claudeStageFiles,
  opencode: () => ({}),
};

export const stageFiles = (harness: Harness): Files => withNotices(STAGE_FILES[harness]());
