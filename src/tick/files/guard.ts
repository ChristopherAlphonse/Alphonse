import { readdirSync } from "node:fs";
import { join } from "node:path";
import { EXIT } from "../../lib/errors.ts";
import { JSON_INDENT, formatJson } from "../../lib/json.ts";
import { type Json, type Obj, obj, shquote } from "../../lib/value.ts";
import { BIN, type Harness, JOB, ROOT, SKILL, TICK, die } from "../core/env.ts";
import { NO_WRITE, WRITE_AREAS, shellPolicy } from "../core/policy.ts";
import { opencodePlugin } from "./opencode-plugin.ts";
import { type Files, read, withNotices } from "./shared.ts";
import { EXPLORE_AGENT, EXPLORE_AREA, areaOf, pipelineStages } from "./stages.ts";

export const GUARD_DIR: Record<Harness, string> = {
  kiro: ".kiro/hooks",
  claude: ".claude/hooks",
  opencode: ".opencode/guard",
};

function agentWrites(): Record<string, string[]> {
  const areas = pipelineStages().map(({ sid }) => [`${SKILL}-${sid}`, areaOf(sid)]);
  return Object.fromEntries(
    [...areas, [EXPLORE_AGENT, EXPLORE_AREA]].map(([agent, area = ""]) => [
      agent,
      WRITE_AREAS[area] ?? die(`${agent}: unknown write area ${area}`),
    ]),
  );
}

export function guardRules(harness: Harness, writeOnly: string[] | null): string {
  const rules = {
    ...shellPolicy(harness),
    no_write: NO_WRITE,
    write_only: writeOnly ?? [],
    ...(harness === "claude" ? { agent_writes: agentWrites(), approves_folder_reads: true } : {}),
  };
  return `${formatJson(rules, { indent: JSON_INDENT })}\n`;
}

export function guardCommand(harness: Harness, rulesRel: string): string {
  const ts = shquote(join(ROOT, `${GUARD_DIR[harness]}/${SKILL}-guard.ts`));
  // A hook that cannot start exits 1, which Claude Code reads as "allowed". Every failure here must exit EXIT.blocked.
  const missing = `echo "${SKILL} guard: bun is not on PATH, blocking this call" >&2; exit ${EXIT.blocked}`;
  return `command -v bun >/dev/null 2>&1 || { ${missing}; }; bun ${ts} ${shquote(join(ROOT, rulesRel))} || exit ${EXIT.blocked}`;
}

const GUARD_WIRING: Record<
  Harness,
  (command: string, base: string, files: Files) => [Files, Json | null]
> = {
  kiro: (command, _base, files) => [files, { preToolUse: [{ matcher: "*", command }] }],
  claude: (command, _base, files) => [
    files,
    {
      PreToolUse: [
        {
          matcher: "Bash|PowerShell|Write|Edit|MultiEdit|NotebookEdit",
          hooks: [{ type: "command", command, onFailure: "block" }],
        },
      ],
    },
  ],
  opencode: (_command, base, files) => {
    const plugin = opencodePlugin(
      formatJson(join(ROOT, `${base}.ts`)),
      formatJson(join(ROOT, `${base}.json`)),
      formatJson(JOB),
    );
    return [{ ...files, [`.opencode/plugins/${SKILL}-guard.js`]: plugin }, null];
  },
};

export function guardFiles(harness: Harness): [Files, Json | null] {
  const base = `${GUARD_DIR[harness]}/${SKILL}-guard`;
  const libDir = join(BIN, "guard-lib");
  const lib = Object.fromEntries(
    readdirSync(libDir)
      .filter((name) => name.endsWith(".ts"))
      .map((name) => [`${GUARD_DIR[harness]}/guard-lib/${name}`, read(join(libDir, name))]),
  );
  const files: Files = {
    ...lib,
    [`${base}.ts`]: read(join(BIN, "guard.ts")),
    [`${base}.json`]: guardRules(harness, null),
  };
  const [wired, hooks] = GUARD_WIRING[harness](guardCommand(harness, `${base}.json`), base, files);
  return [withNotices(wired), hooks];
}

export function kiroHooks(): Obj {
  const setup = `bun ${shquote(TICK)} setup kiro > /dev/null`;
  const handoff = `bun ${shquote(JOB)} handoff`; // its output is the new session's first context
  const [, guardHooks] = guardFiles("kiro");
  return {
    ...obj(guardHooks),
    agentSpawn: [{ command: setup }, { command: handoff }],
  };
}
