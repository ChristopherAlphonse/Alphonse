import { JSON_INDENT, formatJson } from "../../lib/json.ts";
import { type Json } from "../../lib/value.ts";
import { SKILL } from "../core/env.ts";
import { kiroPermissions } from "../core/policy.ts";
import { KIRO_TOOLS, stageFiles } from "./agents.ts";
import { guardFiles, kiroHooks } from "./guard.ts";
import { type Files, withNotices } from "./shared.ts";

const KIRO_DESCRIPTION =
  "Software alphonse orchestrator. Runs one pass of the alphonse skill; plain git commit and push are allowed, never force-push or open a PR or MR.";
const KIRO_PROMPT =
  "Use the alphonse skill. Run one pass and stop. Plain git commit and push are allowed; never force-push, merge, or create a PR or MR.";

const json = (value: Json): string => `${formatJson(value, { indent: JSON_INDENT })}\n`;

/**
 * Every file `tick install` writes into the project, keyed by path relative to the project root:
 * the Kiro orchestrator agent, the guard script with its rules, and the stage agents.
 */
export function policyFiles(): Files {
  const agent: Json = {
    name: SKILL,
    description: KIRO_DESCRIPTION,
    prompt: KIRO_PROMPT,
    tools: KIRO_TOOLS,
    resources: [`skill://.kiro/skills/${SKILL}/SKILL.md`],
    hooks: kiroHooks(),
    permissions: kiroPermissions(null),
  };
  const [kiroGuardFiles] = guardFiles();
  return withNotices({
    [`.kiro/agents/${SKILL}.json`]: json(agent),
    ...kiroGuardFiles,
    ...stageFiles(),
  });
}
