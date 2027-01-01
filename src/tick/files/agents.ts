import { JSON_INDENT, formatJson } from "../../lib/json.ts";
import { type Json, type Obj } from "../../lib/value.ts";
import { type Harness, SKILL } from "../core/env.ts";
import { type OpencodeRule, NO_WRITE, WRITE_AREAS, kiroPermissions } from "../core/policy.ts";
import { tierWindow } from "../core/compact-window.ts";
import { stepLimit } from "../core/steps.ts";
import { GUARD_DIR, guardCommand, guardRules } from "./guard.ts";
import { type Files, withNotices } from "./shared.ts";
import { stamp } from "./stamp.ts";
import {
  EXPLORE_AGENT,
  EXPLORE_AREA,
  type Stage,
  areaOf,
  needsSkillTool,
  pickModel,
  pipelineStages,
  stagePrompt,
} from "./stages.ts";

export const KIRO_TOOLS = ["read", "write", "shell", "grep", "glob", "subagent"];
const KIRO_STAGE_TOOLS = [
  ...KIRO_TOOLS.filter((tool) => tool !== "subagent"),
  `subagent/${EXPLORE_AGENT}`,
];
const CLAUDE_TOOLS = ["Bash", "Read", "Write", "Edit", "Glob", "Grep", "NotebookEdit", "TodoWrite"];
const claudeTools = (stage: Stage): string[] => [
  ...CLAUDE_TOOLS,
  ...(needsSkillTool(stage) ? ["Skill"] : []),
  `Agent(${EXPLORE_AGENT})`,
];
const OPENCODE_DENIED_ACTIONS = ["webfetch", "websearch", "generate_image"];
const EXPLORE = "explore";
const EXPLORE_TIER = "small";
const EXPLORE_DESCRIPTION =
  "Read-only search across many files. Give it a question; it answers with the conclusion and the file:line evidence, not the files.";
const EXPLORE_PROMPT = [
  "You are the alphonse explore agent. You only read: find what the question asks across the repository and answer it.",
  "Answer with the conclusion first, then the evidence as file:line references and the shortest quotes that prove it.",
  "Never paste whole files or long listings: the agent that asked keeps only your answer, so every line you return costs its context.",
  "If the files do not settle the question, say what you searched and what is still unknown.",
].join(" ");
const CLAUDE_EXPLORE_TOOLS = ["Read", "Grep", "Glob"];
const KIRO_EXPLORE_TOOLS = ["read", "grep", "glob"];
const OPENCODE_EXPLORE_DENIED = ["edit", "shell", "subagent", "skill", ...OPENCODE_DENIED_ACTIONS];
const CLAUDE_TIER: Record<string, string> = {
  large: "opus",
  mid: "sonnet",
  small: "haiku",
};
/** Kiro's model for each tier. An account may not offer every one of them. */
const KIRO_TIER: Record<string, string> = {
  large: "claude-opus-5.5",
  mid: "claude-sonnet-5.5",
  small: "claude-haiku-4.5",
};

/** Each CLI's model for a tier. OpenCode's agents name no model, so its passes cannot move to another tier. */
export const TIER_MODELS: Record<Harness, Record<string, string>> = {
  claude: CLAUDE_TIER,
  opencode: {},
  kiro: KIRO_TIER,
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
      tools: KIRO_STAGE_TOOLS,
      resources: [],
      hooks: {
        preToolUse: [
          {
            matcher: "*",
            command: guardCommand("kiro", `${GUARD_DIR.kiro}/${SKILL}-guard-${area}.json`),
          },
        ],
      },
      permissions: kiroPermissions(WRITE_AREAS[area] ?? null, [EXPLORE_AGENT]),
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
          command: guardCommand("kiro", `${GUARD_DIR.kiro}/${SKILL}-guard-${EXPLORE_AREA}.json`),
        },
      ],
    },
    permissions: { rules: [{ capability: "fs_read", effect: "allow" }] },
  };
  files[`.kiro/agents/${EXPLORE_AGENT}.json`] = `${formatJson(explore, { indent: JSON_INDENT })}\n`;
  return files;
}

const claudeTurns = (sid: string): string[] => {
  const steps = stepLimit(sid);
  return steps === undefined ? [] : [`maxTurns: ${steps}`];
};
const opencodeSteps = (sid: string): Obj => {
  const steps = stepLimit(sid);
  return steps === undefined ? {} : { steps };
};

function claudeStageFiles(): Files {
  const mark = stamp();
  const files: Files = {};
  for (const stage of pipelineStages()) {
    const { sid } = stage;
    const model = pickModel(CLAUDE_TIER, sid);
    const head = [
      `name: ${SKILL}-${sid}`,
      `description: Alphonse ${sid} stage agent. ${mark}`,
      `tools: ${claudeTools(stage).join(", ")}`,
      ...(model ? [`model: ${model}`] : []), // no model the CLI has: it runs its own default
      ...claudeTurns(sid),
    ];
    files[`.claude/agents/${SKILL}-${sid}.md`] =
      `---\n${head.join("\n")}\n---\n\n${stagePrompt(stage, areaOf(sid))}\n`;
  }
  const explore = [
    `name: ${EXPLORE_AGENT}`,
    `description: ${EXPLORE_DESCRIPTION} ${mark}`,
    `tools: ${CLAUDE_EXPLORE_TOOLS.join(", ")}`,
    `model: ${CLAUDE_TIER[EXPLORE_TIER] ?? ""}`,
    `autoCompactWindow: ${tierWindow(EXPLORE_TIER)}`,
    ...claudeTurns(EXPLORE),
  ];
  files[`.claude/agents/${EXPLORE_AGENT}.md`] =
    `---\n${explore.join("\n")}\n---\n\n${EXPLORE_PROMPT}\n`;
  return files;
}

const opencodeDeny = (actions: string[]): OpencodeRule[] =>
  actions.map((action) => ({ action, resource: "*", effect: "deny" }));

export function opencodeStageAgents(): Obj {
  const mark = stamp();
  const agents: Obj = {};
  for (const stage of pipelineStages()) {
    const { sid } = stage;
    const area = areaOf(sid);
    const edit: OpencodeRule[] = [
      ...opencodeDeny(["edit"]),
      ...(WRITE_AREAS[area] ?? []).map((glob) => ({
        action: "edit",
        resource: glob,
        effect: "allow",
      })),
      ...NO_WRITE.map((glob) => ({ action: "edit", resource: glob, effect: "deny" })),
    ];
    agents[`${SKILL}-${sid}`] = {
      description: `Alphonse ${sid} stage agent. ${mark}`,
      mode: "subagent",
      system: stagePrompt(stage, area),
      permissions: [
        ...edit,
        ...opencodeDeny([
          "subagent",
          ...(needsSkillTool(stage) ? [] : ["skill"]),
          ...OPENCODE_DENIED_ACTIONS,
        ]),
        { action: "subagent", resource: EXPLORE_AGENT, effect: "allow" },
      ],
      ...opencodeSteps(sid),
    };
  }
  agents[EXPLORE_AGENT] = {
    description: `${EXPLORE_DESCRIPTION} ${mark}`,
    mode: "subagent",
    system: EXPLORE_PROMPT,
    permissions: opencodeDeny(OPENCODE_EXPLORE_DENIED),
    ...opencodeSteps(EXPLORE),
  };
  return agents;
}

const STAGE_FILES: Record<Harness, () => Files> = {
  kiro: kiroStageFiles,
  claude: claudeStageFiles,
  opencode: () => ({}),
};

export const stageFiles = (harness: Harness): Files => withNotices(STAGE_FILES[harness]());
