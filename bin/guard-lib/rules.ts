export type Rules = {
  deny: string[];
  ask: string[];
  allow: string[];
  no_write: string[];
  write_only: string[];
  agent_writes?: Record<string, string[]>;
  approves_folder_reads?: boolean;
};
export type Args = Record<string, unknown>;

export const isRecord = (value: unknown): value is Args =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isAgentWrites = (value: unknown): value is Record<string, string[]> =>
  isRecord(value) && Object.values(value).every(isStrings);
export const isStrings = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === "string");

// A rules file missing any list is a crash, so the guard blocks.
export function parseRules(raw: unknown): Rules {
  if (isRecord(raw)) {
    const { deny, ask, allow, no_write: noWrite, write_only: writeOnly } = raw;
    const agentWrites = raw["agent_writes"] ?? {};
    const approvesFolderReads = raw["approves_folder_reads"] ?? false;
    const hasEveryList =
      isStrings(deny) &&
      isStrings(ask) &&
      isStrings(allow) &&
      isStrings(noWrite) &&
      isStrings(writeOnly) &&
      isAgentWrites(agentWrites) &&
      typeof approvesFolderReads === "boolean";
    if (hasEveryList) {
      const rules = {
        deny,
        ask,
        allow,
        no_write: noWrite,
        write_only: writeOnly,
        ...(approvesFolderReads ? { approves_folder_reads: approvesFolderReads } : {}),
      };
      return raw["agent_writes"] === undefined ? rules : { ...rules, agent_writes: agentWrites };
    }
  }
  throw new TypeError("bad rules");
}

/** The rules for one agent: its own write areas when `agent_writes` names it, else the shared ones. */
export function rulesFor(rules: Rules, agent: unknown): Rules {
  const areas = rules.agent_writes ?? {};
  const isScoped = typeof agent === "string" && Object.hasOwn(areas, agent);
  return isScoped ? { ...rules, write_only: areas[agent] ?? [] } : rules;
}
