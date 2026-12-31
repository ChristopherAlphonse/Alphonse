import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { EXIT } from "../../lib/errors.ts";
import { JSON_INDENT, formatJson } from "../../lib/json.ts";
import { type Json, obj, shquote, uniq } from "../../lib/value.ts";
import {
  BIN,
  CLAUDE_SETTINGS,
  type Harness,
  JOB,
  ROOT,
  SETUP_HOOK_MARK,
  SKILL,
  TICK,
} from "../core/env.ts";
import { claudeRules, kiroPermissions, opencodePolicies, opencodeRules } from "../core/policy.ts";
import { realpathOfExistingPrefix } from "../install/fs-util.ts";
import { KIRO_TOOLS, opencodeStageAgents, stageFiles } from "./agents.ts";
import { guardFiles, kiroHooks } from "./guard.ts";
import { type Files, read, withNotices } from "./shared.ts";

const GENERATED_STATUS = `.claude/hooks/${SKILL}-status.ts`;
const KIRO_DESCRIPTION =
  "Software alphonse orchestrator. Runs one pass of the alphonse skill; plain git commit and push are allowed, never force-push or open a PR or MR.";
const KIRO_PROMPT =
  "Use the alphonse skill. Run one pass and stop. Plain git commit and push are allowed; never force-push, merge, or create a PR or MR.";

const json = (value: Json): string => `${formatJson(value, { indent: JSON_INDENT })}\n`;
const commandHook = (command: string) => ({ type: "command", command });

function claudeHooks(guardHooks: Json | null): Json {
  const setup = commandHook(`${SETUP_HOOK_MARK}${shquote(TICK)} setup claude > /dev/null`);
  const handoff = commandHook(`${SETUP_HOOK_MARK}${shquote(JOB)} handoff`);

  const pipelineCheck = commandHook(
    `grep -q 'alphonse/pipeline.json' || exit ${EXIT.ok}; ${SETUP_HOOK_MARK}${shquote(JOB)} pipeline check >&2 || exit ${EXIT.blocked}`,
  );
  return {
    ...obj(guardHooks),
    SessionStart: [{ hooks: [setup, handoff] }],
    PostToolUse: [{ matcher: "Edit|Write", hooks: [pipelineCheck] }],
  };
}

function skillDirs(): string[] {
  const dir = join(homedir(), ".claude", "skills");
  if (!existsSync(dir)) {
    return [];
  }
  return uniq([
    dir,
    ...readdirSync(dir).map((name) => dirname(realpathOfExistingPrefix(join(dir, name)))),
  ]);
}

function claudePolicyFiles(): Files {
  const perms = {
    deny: claudeRules("deny"),
    ask: claudeRules("ask"),
    allow: claudeRules("allow"),
    additionalDirectories: skillDirs(),
  };
  const [files, guardHooks] = guardFiles("claude");
  const status = commandHook(`bun ${shquote(join(ROOT, GENERATED_STATUS))} --claude`);
  files[GENERATED_STATUS] = read(join(BIN, "status.ts"));
  return {
    [CLAUDE_SETTINGS]: json({
      permissions: perms,
      hooks: claudeHooks(guardHooks),
      statusLine: status,
    }),
    ...files,
    ...stageFiles("claude"),
  };
}

function opencodePolicyFiles(): Files {
  const cfg = {
    permissions: opencodeRules(),
    agents: opencodeStageAgents(),
    policies: opencodePolicies(),
  };
  const [opencodeGuardFiles] = guardFiles("opencode");
  return { "opencode.jsonc": json(cfg), ...opencodeGuardFiles };
}

function kiroPolicyFiles(): Files {
  const agent: Json = {
    name: SKILL,
    description: KIRO_DESCRIPTION,
    prompt: KIRO_PROMPT,
    tools: KIRO_TOOLS,
    resources: [`skill://.kiro/skills/${SKILL}/SKILL.md`],
    hooks: kiroHooks(),
    permissions: kiroPermissions(null),
  };
  const [kiroGuardFiles] = guardFiles("kiro");
  return {
    [`.kiro/agents/${SKILL}.json`]: json(agent),
    ...kiroGuardFiles,
    ...stageFiles("kiro"),
  };
}

const POLICY_FILES: Record<Harness, () => Files> = {
  kiro: kiroPolicyFiles,
  claude: claudePolicyFiles,
  opencode: opencodePolicyFiles,
};

export const policyFiles = (harness: Harness): Files => withNotices(POLICY_FILES[harness]());
