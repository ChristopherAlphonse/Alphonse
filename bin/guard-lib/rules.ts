export type Rules = {
  deny: string[];
  ask: string[];
  allow: string[];
  no_write: string[];
  write_only: string[];
};
export type Args = Record<string, unknown>;

export const isRecord = (value: unknown): value is Args =>
  typeof value === "object" && value !== null && !Array.isArray(value);
export const isStrings = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === "string");

/** A rules file missing any list is a crash, so the guard blocks (the Python guard raised KeyError). */
export function parseRules(raw: unknown): Rules {
  if (isRecord(raw)) {
    const { deny, ask, allow, no_write: noWrite, write_only: writeOnly } = raw;
    if (
      isStrings(deny) &&
      isStrings(ask) &&
      isStrings(allow) &&
      isStrings(noWrite) &&
      isStrings(writeOnly)
    ) {
      return { deny, ask, allow, no_write: noWrite, write_only: writeOnly };
    }
  }
  throw new TypeError("bad rules");
}
