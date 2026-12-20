import { readdirSync } from "node:fs";
import { join } from "node:path";
import { EXIT } from "../../lib/errors.ts";
import { JSON_INDENT, formatJson } from "../../lib/json.ts";
import { type Json, type Obj, obj, shquote } from "../../lib/value.ts";
import { BIN, JOB, ROOT, SKILL, TICK } from "../core/env.ts";
import { NO_WRITE, shellPolicy } from "../core/policy.ts";
import { type Files, read, withNotices } from "./shared.ts";

export const GUARD_DIR = ".kiro/hooks";

export function guardRules(writeOnly: string[] | null): string {
  return `${formatJson({ ...shellPolicy(), no_write: NO_WRITE, write_only: writeOnly ?? [] }, { indent: JSON_INDENT })}\n`;
}

export function guardCommand(rulesRel: string): string {
  const ts = shquote(join(ROOT, `${GUARD_DIR}/${SKILL}-guard.ts`));
  // A hook that cannot start exits 1, which the CLI reads as "allowed". Every failure here must exit EXIT.blocked.
  const missing = `echo "${SKILL} guard: bun is not on PATH, blocking this call" >&2; exit ${EXIT.blocked}`;
  return `command -v bun >/dev/null 2>&1 || { ${missing}; }; bun ${ts} ${shquote(join(ROOT, rulesRel))} || exit ${EXIT.blocked}`;
}

export function guardFiles(): [Files, Json] {
  const base = `${GUARD_DIR}/${SKILL}-guard`;
  const libDir = join(BIN, "guard-lib");
  const lib = Object.fromEntries(
    readdirSync(libDir)
      .filter((name) => name.endsWith(".ts"))
      .map((name) => [`${GUARD_DIR}/guard-lib/${name}`, read(join(libDir, name))]),
  );
  const files: Files = {
    ...lib,
    [`${base}.ts`]: read(join(BIN, "guard.ts")),
    [`${base}.json`]: guardRules(null),
  };
  const hooks = { preToolUse: [{ matcher: "*", command: guardCommand(`${base}.json`) }] };
  return [withNotices(files), hooks];
}

export function kiroHooks(): Obj {
  const setup = `bun ${shquote(TICK)} setup kiro > /dev/null`;
  const handoff = `bun ${shquote(JOB)} handoff`; // its output is the new session's first context
  const [, guardHooks] = guardFiles();
  return {
    ...obj(guardHooks),
    agentSpawn: [{ command: setup }, { command: handoff }],
  };
}
